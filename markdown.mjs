
import {marked} from '/vendor/marked/marked.mjs';
import DOMPurify from '/vendor/dompurify/purify.mjs';
import katex from '/vendor/katex/katex.mjs';

const delimiters=/\x60{3,}[\s\S]*?\x60{3,}|~~~[\s\S]*?~~~|\x60+[^\x60\n]+\x60+|\\[$\\]|\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$(?!\s)((?:\\.|[^$\n])+?)\$|(!?)\[\[([^\]\r\n]+)\]\]/gu;

export function renderMarkdown(target,source){
  const fragments=[];
  const stamp='TEXPIN'+crypto.randomUUID().replaceAll('-','')+'M';
  const body=source.replace(/^---\s*\n[\s\S]*?\n---\s*(?:\n|$)/,'')
    .replace(delimiters,(token,block,bracket,paren,inline,image,wiki)=>{
      if(wiki!==undefined){
        const [path,title]=wiki.split('|',2);
        const safePath=path.trim().replace(/[()\\\r\n]/g,match=>encodeURIComponent(match));
        const safeTitle=(title||path).replace(/[[\]]/g,'');
        return (image?'!':'')+'['+safeTitle+']('+safePath+')';
      }
      const text=block??bracket??paren??inline;
      if(text===undefined)return token;
      const id=fragments.push({text,display:block!==undefined||bracket!==undefined})-1;
      return stamp+id+'END';
    });
  const html=marked.parse(body,{gfm:true,breaks:false});
  const clean=DOMPurify.sanitize(html,{RETURN_DOM_FRAGMENT:true,FORBID_TAGS:['form','input','button','style','iframe','video','audio'],
    FORBID_ATTR:['style','srcset'],SANITIZE_NAMED_PROPS:true});
  const walk=document.createTreeWalker(clean,NodeFilter.SHOW_TEXT), placeholders=new RegExp(stamp+'(\\d+)END','g');
  let node;
  const items=[];
  while((node=walk.nextNode()))if(node.data.includes(stamp))items.push(node);
  for(const text of items){
    const replace=document.createDocumentFragment();
    let cursor=0;
    for(const m of text.data.matchAll(placeholders)){
      replace.append(text.data.slice(cursor,m.index));
      const def=fragments[Number(m[1])], math=document.createElement(def.display?'div':'span');
      katex.render(def.text,math,{displayMode:def.display,throwOnError:false,trust:false,strict:'ignore'});
      replace.append(math);
      cursor=m.index+m[0].length;
    }
    replace.append(text.data.slice(cursor));text.replaceWith(replace);
  }
  for(const image of clean.querySelectorAll('img')){
    const src=image.getAttribute('src');
    if(!src||/^[a-z][a-z\d+.-]*:|^\/\//i.test(src)) {
      image.replaceWith(document.createTextNode(image.alt||''));
      continue;
    }
    let decoded=src;
    try{decoded=decodeURI(src);}catch{}
    image.src='/resource?path='+encodeURIComponent(decoded);
    image.loading='lazy';
  }
  for(const link of clean.querySelectorAll('a[href]')){
    const url=link.getAttribute('href');
    if(/^https?:|^mailto:/i.test(url)){link.target='_blank';link.rel='noopener noreferrer';}
    else if(!url.startsWith('#'))link.removeAttribute('href');
  }
  for(const quote of clean.querySelectorAll('blockquote')){
    const first=quote.querySelector('p');
    const callout=first?.textContent.match(/^\[!([A-Z-]+)\][+-]?(?:[^\S\n]*(\S[^\n]*))?/i);
    if(callout){
      const title=document.createElement('strong');title.textContent=callout[2]||callout[1].toUpperCase();
      quote.classList.add('callout');first.textContent=first.textContent.slice(callout[0].length).trim();quote.prepend(title);
      if(!first.textContent)first.remove();
    }
  }
  const seen=new Set();
  for(const title of clean.querySelectorAll('h1,h2,h3,h4,h5,h6')){
    const base=title.textContent.trim().toLowerCase().replace(/[^\p{Letter}\p{Number}\s_-]/gu,'').replace(/\s+/g,'-');
    let value=base,i=2;
    while(seen.has(value))value=base+'-'+i++;
    if(value){title.id=value;seen.add(value);}
  }
  target.replaceChildren(clean);
}
