const reduced=matchMedia('(prefers-reduced-motion: reduce)');let paused=reduced.matches;const motion=document.getElementById('motion');function setMotion(){document.body.classList.toggle('paused',paused);motion.setAttribute('aria-pressed',String(paused));motion.setAttribute('aria-label',paused?'Play animations':'Pause animations');motion.textContent=paused?'▷':'Ⅱ';if(paused){document.querySelectorAll('.reveal').forEach(el=>el.classList.add('visible'));}}motion.addEventListener('click',()=>{paused=!paused;setMotion();});reduced.addEventListener('change',()=>{paused=reduced.matches;setMotion();});setMotion();
if(!reduced.matches){document.documentElement.classList.add('js-motion');const observer=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add('visible');observer.unobserve(entry.target);}}),{threshold:.08});document.querySelectorAll('.reveal').forEach(el=>observer.observe(el));}
const scene=document.getElementById('ear-scene');let pointerFrame=0;scene.addEventListener('pointermove',event=>{if(paused||reduced.matches||event.pointerType==='touch')return;cancelAnimationFrame(pointerFrame);pointerFrame=requestAnimationFrame(()=>{const box=scene.getBoundingClientRect();scene.style.setProperty('--mx',(event.clientX-box.left-box.width/2)/8);scene.style.setProperty('--my',(event.clientY-box.top-box.height/2)/8);});});scene.addEventListener('pointerleave',()=>{cancelAnimationFrame(pointerFrame);scene.style.setProperty('--mx',0);scene.style.setProperty('--my',0);});

const sourceNames=[['x','X'],['reddit','Reddit'],['github','GitHub'],['bluesky','Bluesky'],['ycombinator','Hacker News'],['rss','RSS'],['lobsters','Lobsters']];
document.querySelector('.source-names').innerHTML=sourceNames.map(([icon,name])=>`<span>${OpenlistenIcons.renderIcon('brand:'+icon)}${name}</span>`).join('');

const inboxFrame=document.querySelector('.real-inbox-frame iframe');
let inboxSize=null;
let inboxDetailOpen=false;
let beforeInboxDetail=0;
let inboxResizeFrame=0;
function sizeInbox(){
  if(!inboxSize)return;
  const height=inboxSize.detailOpen?Math.max(240,Math.min(window.innerHeight-32,760)):inboxSize.flow?Math.max(240,inboxSize.height):800;
  inboxFrame.style.height=`${Math.ceil(height)}px`;
}
window.addEventListener('message',event=>{
  if(event.origin!==location.origin||event.source!==inboxFrame.contentWindow||event.data?.type!=='openlisten:inbox-size')return;
  const opening=event.data.mobile&&event.data.detailOpen&&!inboxDetailOpen;
  const closing=inboxDetailOpen&&!event.data.detailOpen;
  if(opening)beforeInboxDetail=window.scrollY;
  inboxDetailOpen=event.data.mobile&&event.data.detailOpen;
  document.documentElement.classList.toggle('inbox-detail-open',inboxDetailOpen);
  inboxSize=event.data;
  sizeInbox();
  cancelAnimationFrame(inboxResizeFrame);
  inboxResizeFrame=requestAnimationFrame(()=>{
    if(opening)window.scrollTo({top:window.scrollY+inboxFrame.getBoundingClientRect().top-16,behavior:'instant'});
    if(closing)window.scrollTo({top:beforeInboxDetail,behavior:'instant'});
  });
});
window.addEventListener('resize',sizeInbox);
