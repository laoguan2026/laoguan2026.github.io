(() => {
  const controls=document.querySelector('[data-article-index]');
  if(!controls) return;
  const query=document.getElementById('article-query'),category=document.getElementById('article-category');
  const tag=document.getElementById('article-tag'),album=document.getElementById('article-album');
  const rows=[...document.querySelectorAll('[data-index-row]')];
  const normalize=value=>value.normalize('NFKC').toLocaleLowerCase().trim();
  const initial=new URLSearchParams(location.search);
  query.value=initial.get('q')||'';
  category.value=initial.get('category')||'';
  tag.value=initial.get('tag')||'';
  album.value=initial.get('album')||'';
  function apply(updateUrl=true) {
    const words=normalize(query.value).split(/\s+/).filter(Boolean);
    const wantedTag=normalize(tag.value);
    rows.forEach(row=>{
      const matchesText=words.every(word=>normalize(row.dataset.search).includes(word));
      const matchesCategory=!category.value||row.dataset.category.split('|').includes(category.value);
      const matchesTag=!wantedTag||row.dataset.tags.split('|').some(value=>normalize(value)===wantedTag);
      const matchesAlbum=!album.value||(album.value==='_standalone'?!row.dataset.album:row.dataset.album===album.value);
      row.hidden=!(matchesText&&matchesCategory&&matchesTag&&matchesAlbum);
    });
    const count=rows.filter(row=>!row.hidden).length;
    document.getElementById('article-count').textContent=count;
    document.getElementById('article-empty').hidden=count!==0;
    if(updateUrl){
      const url=new URL(location.href);
      for(const [key,value] of [['q',query.value.trim()],['category',category.value],['tag',tag.value],['album',album.value]]){
        value?url.searchParams.set(key,value):url.searchParams.delete(key);
      }
      history.replaceState(null,'',url);
    }
  }
  query.addEventListener('input',()=>apply());
  [category,tag,album].forEach(control=>control.addEventListener('change',()=>apply()));
  document.getElementById('article-reset').addEventListener('click',()=>{
    query.value='';category.value='';tag.value='';album.value='';apply();query.focus();
  });
  apply(false);
})();
