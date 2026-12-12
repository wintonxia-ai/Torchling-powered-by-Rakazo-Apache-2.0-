const byId=id=>document.getElementById(id);
const theme=byId('theme');
function setTheme(light){
 document.documentElement.classList.toggle('light',light);
 theme.textContent=light?'☾':'☀'; theme.setAttribute('aria-pressed',String(light));
}
try{setTheme(localStorage.getItem('torchling-doc-theme')==='light')}catch{setTheme(false)}
theme.onclick=()=>{const light=!document.documentElement.classList.contains('light');setTheme(light);try{localStorage.setItem('torchling-doc-theme',light?'light':'dark')}catch{}};
const menu=byId('menu'),chapters=byId('chapters');
function showMenu(open){chapters.classList.toggle('open',open);menu.setAttribute('aria-expanded',String(open))}
menu.onclick=()=>showMenu(!chapters.classList.contains('open'));
document.addEventListener('click',e=>{if(!chapters.contains(e.target)&&!menu.contains(e.target))showMenu(false)});
const current=chapters.querySelector('[aria-current]');
if(current&&chapters.clientHeight&&current.offsetTop>chapters.clientHeight-45)chapters.scrollTop=current.offsetTop-chapters.clientHeight/2;
const outline=[...document.querySelectorAll('aside a[href^="#"]')];
function track(){
 const active=outline.filter(link=>document.getElementById(decodeURIComponent(link.hash.slice(1)))?.getBoundingClientRect().top<=140).pop()||outline[0];
 for(const link of outline){if(link===active)link.setAttribute('aria-current','location');else link.removeAttribute('aria-current')}
}
window.addEventListener('scroll',track,{passive:true});track();
const copy=byId('copy');
copy.onclick=async()=>{try{await navigator.clipboard.writeText(document.querySelector('article').innerText);copy.textContent='已复制'}catch{const range=document.createRange();range.selectNodeContents(document.querySelector('article'));const sel=getSelection();sel.removeAllRanges();sel.addRange(range);copy.textContent='正文已选中'}setTimeout(()=>copy.textContent='复制正文',2200)};
const dialog=byId('finder'),query=byId('query'),results=byId('results');let index;
function render(){
 if(!index)return;
 results.replaceChildren();const term=query.value.trim().toLocaleLowerCase();
 const rank=p=>p.title.toLowerCase().includes(term)?0:1;
 const hits=index.filter(p=>(p.title+' '+p.text).toLowerCase().includes(term)).sort((a,b)=>term?rank(a)-rank(b):0);
 for(const p of hits.slice(0,term?14:5)){
  const a=document.createElement('a'),meta=document.createElement('small');a.href=p.url;a.append(p.title);
  const pos=p.text.toLowerCase().indexOf(term),start=Math.max(0,pos-12);meta.textContent=term?p.text.slice(start,start+66):p.group;
  a.append(meta);results.append(a);
 }
 if(!hits.length)results.textContent='没有找到相关章节，请换一个关键词。';
}
async function openSearch(){
 if(!dialog.open)dialog.showModal();query.value='';query.focus();
 if(!index){results.textContent='正在加载文档…';try{const response=await fetch('search-index.json');if(!response.ok)throw Error();index=await response.json()}catch{results.textContent='暂时无法加载搜索，请从章节导航阅读。';return}}
 render();
}
byId('search').onclick=openSearch;byId('close').onclick=()=>dialog.close();
dialog.onclick=e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close()}};
query.addEventListener('input',render);
query.addEventListener('keydown',e=>{const first=results.querySelector('a');if(e.key==='Enter'&&first)first.click();if(e.key==='ArrowDown'&&first){e.preventDefault();first.focus()}});
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();openSearch()}if(e.key==='Escape')showMenu(false)});
