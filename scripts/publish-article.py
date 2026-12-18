"""Publish the current article content commit through GitHub's Git database API."""
import base64, datetime, hashlib, itertools, json, os, re, subprocess, urllib.error, urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
API = 'https://api.github.com'
PROJECT = '/repos/laoguan2026/laoguan2026.github.io'
TOKEN = os.environ.get('SHAMIRSOL_GITHUB_TOKEN') or os.environ.get('GITHUB_TOKEN')
if not TOKEN: raise SystemExit('没有找到 SHAMIRSOL_GITHUB_TOKEN。')

def safe(value): return str(value).replace(TOKEN, '[REDACTED]')
def api(path, method='GET', payload=None):
    data = json.dumps(payload, ensure_ascii=False).encode() if payload is not None else None
    req = urllib.request.Request(API + path, data=data, method=method, headers={
        'Authorization':'Bearer '+TOKEN, 'Accept':'application/vnd.github+json',
        'User-Agent':'ShamirsolArticlePublisher', 'X-GitHub-Api-Version':'2022-11-28',
        'Content-Type':'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=30) as response:
            raw = response.read(); return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as error:
        raise RuntimeError(safe(f'GitHub API {error.code}: {error.read().decode(errors="replace")[:700]}')) from None
def git(*args, binary=False):
    result = subprocess.run(['git','-C',str(REPO),*args], capture_output=True,
        text=not binary, encoding=None if binary else 'utf-8', errors=None if binary else 'replace',
        env={**os.environ,'GIT_TERMINAL_PROMPT':'0'})
    if result.returncode: raise RuntimeError(safe(result.stderr or result.stdout))
    return result.stdout if binary else result.stdout.strip()

if git('branch','--show-current') != 'main': raise RuntimeError('请在 main 分支发布文章。')
head, parent = git('rev-parse','HEAD'), git('rev-parse','HEAD^')
remote = api(PROJECT+'/git/ref/heads/main')['object']['sha']
if remote != parent: raise RuntimeError('GitHub main 已有新提交，请先同步后再发布。')
changed = git('diff-tree','--no-commit-id','--name-status','-r','-z','HEAD').split('\0')
entries=[]
for i in range(0,len(changed)-1,2):
    status,path=changed[i],changed[i+1]
    if not path: break
    if status=='D': entries.append({'path':path,'mode':'100644','type':'blob','sha':None}); continue
    if status not in ('A','M'): raise RuntimeError('文章提交只能新增、修改或删除文件。')
    mode=git('ls-tree','HEAD','--',path).split()[0]
    data=git('show','HEAD:'+path,binary=True)
    try:
        entries.append({'path':path,'mode':mode,'type':'blob','content':data.decode('utf-8')})
    except UnicodeDecodeError:
        blob=api(PROJECT+'/git/blobs','POST',{'content':base64.b64encode(data).decode(),'encoding':'base64'})
        entries.append({'path':path,'mode':mode,'type':'blob','sha':blob['sha']})
tree_sha, base_tree = git('rev-parse','HEAD^{tree}'), git('rev-parse',parent+'^{tree}')
tree=api(PROJECT+'/git/trees','POST',{'base_tree':base_tree,'tree':entries})
if tree['sha'] != tree_sha: raise RuntimeError('上传的文章树与本地测试版本不一致。')
raw=git('cat-file','-p','HEAD'); headers,message=raw.split('\n\n',1)
def identity(kind):
    value=next(line[len(kind)+1:] for line in headers.splitlines() if line.startswith(kind+' '))
    match=re.fullmatch(r'(.*) <([^>]+)> (\d+) ([+-]\d{4})',value)
    name,email,stamp,zone=match.groups(); minutes=(int(zone[1:3])*60+int(zone[3:]))*(1 if zone[0]=='+' else -1)
    date=datetime.datetime.fromtimestamp(int(stamp),datetime.timezone(datetime.timedelta(minutes=minutes))).isoformat()
    return {'name':name,'email':email,'date':date},int(stamp),zone
author,author_time,author_zone=identity('author'); committer,committer_time,committer_zone=identity('committer')
commit_message=os.environ.get('SHAMIRSOL_COMMIT_MESSAGE',message.rstrip('\n'))
commit=api(PROJECT+'/git/commits','POST',{'message':commit_message,'tree':tree_sha,'parents':[parent],'author':author,'committer':committer})
published=commit['sha']
if published != head:
    payload=None
    for az,cz,ending in itertools.product([author_zone,'+0000'],[committer_zone,'+0000'],['\n','\n\n','']):
        body=(f'tree {tree_sha}\nparent {parent}\nauthor {author["name"]} <{author["email"]}> {author_time} {az}\ncommitter {committer["name"]} <{committer["email"]}> {committer_time} {cz}\n\n'+commit_message+ending).encode()
        digest=hashlib.sha1(b'commit '+str(len(body)).encode()+b'\0'+body).hexdigest()
        if digest==published: payload=body; break
    if payload is None: raise RuntimeError('远端提交无法在本地校验，未更新本地分支。')
    result=subprocess.run(['git','-C',str(REPO),'hash-object','-t','commit','-w','--stdin'],input=payload,capture_output=True,check=True)
    if result.stdout.decode().strip()!=published: raise RuntimeError('本地提交校验失败。')
api(PROJECT+'/git/refs/heads/main','PATCH',{'sha':published,'force':False})
# The API normalizes commit metadata, so the remote commit can have the same
# tree and parent but a different SHA. Move the local ref to that verified SHA.
git('update-ref','refs/heads/main',published,head); git('update-ref','refs/remotes/origin/main',published)
print(json.dumps({'published_commit':published,'files':len(entries),'url':'https://laoguan2026.github.io/?v='+published[:8]},ensure_ascii=False))
