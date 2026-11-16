// THROWAWAY research spike (not a repo): static server + importmap + labels/icons routes
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.env.HOME + '/research/t915';
const PORT = +process.env.PORT || 8775;
const mime = {'.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.json':'application/json','.html':'text/html','.woff2':'font/woff2','.woff':'font/woff'};
function parseModules(file){ const t=fs.readFileSync(file,'utf8'); const out={}; 
  for (const m of t.matchAll(/^\s*'([^']+)'\s*=>\s*(?:'([^']+)'|\[\s*'path'\s*=>\s*'([^']+)')/gm)) { const k=m[1], v=m[2]||m[3]; if(v && v.startsWith('EXT:')) out[k]=v; } return out; }
function importmap(ver){ const imports={}; for (const ext of ['core','backend']) { const m=parseModules(`${ROOT}/${ver}/typo3/sysext/${ext}/Configuration/JavaScriptModules.php`);
  for (const [k,v] of Object.entries(m)) imports[k]=v.replace(/^EXT:([a-z_]+)\//, `/${ver}/typo3/sysext/$1/`); }
  imports['~labels/']='/labels/'+ver+'/'; return {imports}; }
function xlf(file){ const t=fs.readFileSync(file,'utf8'); const o={}; for(const m of t.matchAll(/<trans-unit id="([^"]+)"[^>]*>\s*<source>([\s\S]*?)<\/source>/g)) o[m[1]]=m[2].replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"'); return o; }
const dmap={};
function labelFile(ver,domain){ const [ext,...rest]=domain.split('.'); const key=ver+ext; if(!dmap[key]){ dmap[key]={}; const dir=ROOT+'/'+ver+'/typo3/sysext/'+ext+'/Resources/Private/Language/';
  const walk=(d,pre)=>{ for(const e of fs.readdirSync(d,{withFileTypes:true})){ if(e.isDirectory()){ if(/^[A-Za-z_-]+$/.test(e.name) && !/^(Form|Iso|resources)$/.test(e.name)) walk(d+e.name+'/',[...pre,e.name.toLowerCase().replace(/-/g,'_')]); } else if(e.name.endsWith('.xlf') && !/\.[a-z]{2}\./.test(e.name)){ let n=e.name.slice(0,-4); const pri=n.startsWith('locallang')?(n==='locallang'?0:1):2; n=n==='locallang'?'messages':n.replace(/^locallang_/,'').replace(/-/g,'_'); const dm=[...pre,n].join('.'); const prev=dmap[key][dm]; if(!prev||pri>=prev.pri) dmap[key][dm]={pri,file:d+e.name}; } } }; walk(dir,[]); }
  return dmap[key][rest.join('.')]?.file||null; }
function iconMarkup(ver,[id,size='small',overlay,state='default']){ const reg=JSON.parse(fs.readFileSync(`${ROOT}/${ver}/typo3/sysext/core/Resources/Public/Icons/T3Icons/icons.json`)).icons;
  const i=reg[id]; if(!i) return `<span class="t3js-icon icon icon-size-${size}" data-identifier="${id}"><span class="icon-markup">?</span></span>`;
  const href=`/${ver}/typo3/sysext/core/Resources/Public/Icons/T3Icons/${i.sprite}`;
  return `<span class="t3js-icon icon icon-size-${size} icon-state-${state} icon-${id}" data-identifier="${id}" aria-hidden="true">\n\t<span class="icon-markup"><svg class="icon-color"><use xlink:href="${href}" /></svg></span>\n\t\n</span>`; }
http.createServer((req,res)=>{ const u=new URL(req.url,'http://x'); let p=decodeURIComponent(u.pathname);
  if (p.startsWith('/labels/')) { const [,,ver,domain]=p.split('/'); const f=labelFile(ver,domain); if(!f){res.writeHead(404);return res.end('no domain '+domain);} 
    res.writeHead(200,{'content-type':'text/javascript'}); return res.end(`import { LabelProvider } from "@typo3/backend/localization/label-provider.js";\nexport default new LabelProvider(${JSON.stringify(xlf(f))});`); }
  if (p.startsWith('/mock/')) { const f=process.cwd()+p+'.json'; if(!fs.existsSync(f)){res.writeHead(404);return res.end('{}');} res.writeHead(200,{'content-type':'application/json'}); return res.end(fs.readFileSync(f)); }
  if (p.startsWith('/ajax/icons')) { const ver=u.searchParams.get('v')||'t14'; res.writeHead(200,{'content-type':'text/html'}); return res.end(iconMarkup(ver,JSON.parse(u.searchParams.get('icon')))); }
  if (p.startsWith('/importmap/')) { res.writeHead(200,{'content-type':'application/json'}); return res.end(JSON.stringify(importmap(p.split('/')[2]),null,1)); }
  if (p.startsWith('/lang/')) { const ver=p.split('/')[2]; const o=xlf(`${ROOT}/${ver}/typo3/sysext/core/Resources/Private/Language/wizard.xlf`); res.writeHead(200,{'content-type':'application/json'}); return res.end(JSON.stringify(o)); }
  const base = p.startsWith('/spike/') ? process.cwd()+p.slice(6) : ROOT+p; if(!fs.existsSync(base)||fs.statSync(base).isDirectory()){res.writeHead(404);return res.end('nf '+p);} 
  res.writeHead(200,{'content-type':mime[path.extname(base)]||'application/octet-stream'}); fs.createReadStream(base).pipe(res); }).listen(PORT,'127.0.0.1',()=>console.log('up',PORT));
// extra route: list of modules
import { execSync } from 'node:child_process';
http.createServer((req,res)=>{ const u=new URL(req.url,'http://x'); const m=u.pathname.match(/^\/modlist\/(t13|t14)$/); if(!m){res.writeHead(404);return res.end();}
  const out=[]; for(const ext of ['core','backend']){ const base=`${ROOT}/${m[1]}/typo3/sysext/${ext}/Resources/Public/JavaScript`; const files=execSync(`find ${base} -name '*.js' -not -path '*/Contrib/*'`).toString().trim().split('\n'); for(const f of files) out.push(`@typo3/${ext}/`+f.slice(base.length+1)); }
  res.writeHead(200,{'content-type':'application/json','access-control-allow-origin':'*'}); res.end(JSON.stringify(out)); }).listen(PORT+1,'127.0.0.1');
