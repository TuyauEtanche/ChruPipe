/** A stand-in for the backend: made-up songs and videos with sound, for drive.py */
import http from 'http'; import fs from 'fs'; import path from 'path'
const DIST=process.argv[2], PORT=+process.argv[3], MEDIA=process.argv[4], N=6, SLOW=30
const AU=fs.readFileSync(path.join(MEDIA,'a90.webm'))
const w=ms=>new Promise(r=>setTimeout(r,ms))
const tracks=Array.from({length:N},(_,i)=>({id:'song'+String(i).padStart(7,'0'),title:'Song number '+i,artist:'Artist '+(i%30),artistUrl:'https://music.youtube.com/channel/UC'+(i%30),duration:N<50?90:30,thumbnailUrl:'/api/cover/'+i,...(i===4?{kind:'podcast',title:'Episode 4'}:{})}))
const V=fs.readFileSync(path.join(MEDIA,'v90.webm'))
const vid=id=>({id,title:'Video '+id,uploader:'up',uploaderUrl:'https://www.youtube.com/channel/UC1',duration:90,service:'youtube',isLive:false,subtitles:[],relatedVideos:id==='vidB'?[]:[{id:'vidB',url:'https://www.youtube.com/watch?v=vidB',title:'Video vidB',uploader:'up',uploaderUrl:'',thumbnailUrl:'/api/cover/2',duration:90,viewCount:1,uploadDate:'',service:'youtube',isLive:false}],thumbnailUrl:'/api/cover/1',description:'',hlsUrl:`https://h.googlevideo.com/master.m3u8?id=${id}`,audioStreams:[{url:`https://h.googlevideo.com/aud?dur=90&i=${id}`,quality:'128k',format:'WEBMA_OPUS',codec:'opus',isVideoOnly:false}],videoStreams:[{url:`https://h.googlevideo.com/vid?i=${id}`,quality:'360p',format:'WEBM',codec:'vp8',isVideoOnly:false}]})
const PNG=fs.readFileSync(path.join(MEDIA,'cov.png'))
const T={'.js':'text/javascript','.css':'text/css','.html':'text/html','.png':'image/png','.webmanifest':'application/json','.json':'application/json','.svg':'image/svg+xml'}
http.createServer(async(q,r)=>{const u=new URL(q.url,'http://x'),p=u.pathname
 const j=o=>{r.setHeader('content-type','application/json');r.end(JSON.stringify(o))}
 if(!p.startsWith('/api')){let f=path.join(DIST,p);if(p==='/'||!fs.existsSync(f)||fs.statSync(f).isDirectory())f=path.join(DIST,'index.html');r.setHeader('content-type',T[path.extname(f)]||'application/octet-stream');return r.end(fs.readFileSync(f))}
 if(p.startsWith('/api/cover')){await w(150);r.setHeader('content-type','image/png');r.setHeader('cache-control','max-age=999');return r.end(PNG)}
 if(p==='/api/stream')return j(vid(/v=(\w+)/.exec(u.searchParams.get('url'))?.[1]||'vidA'))
 if(p.startsWith('/api/proxy')&&/master/.test(u.search)){r.setHeader('content-type','application/vnd.apple.mpegurl');return r.end('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Default",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,URI="snd.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360,AUDIO="a"\nv.m3u8\n')}
 if(p.startsWith('/api/stream/')){await w(800);const id=p.split('/').pop()
  return j({id,title:id,uploader:'u',uploaderUrl:'',duration:30,subtitles:[],relatedVideos:[],service:'youtube',thumbnailUrl:'',audioStreams:[{url:`https://h.googlevideo.com/aud?dur=${N<50?90:30}&i=${id}`,quality:'128k',format:'WEBMA_OPUS',codec:'opus',isVideoOnly:false}],videoStreams:[]})}
 if(p.startsWith('/api/proxy')||p==='/api/hls'){const isV=/%2Fvid|\/vid/.test(u.search);const A=isV?V:AU;let gone=false;r.on('close',()=>gone=true)
  const m=/bytes=(\d+)-(\d*)/.exec(q.headers.range||''),s=m?+m[1]:0,e=Math.min(m&&m[2]?+m[2]:A.length-1,A.length-1)
  await w(isV||p==='/api/hls'?300:1200)
  r.writeHead(m?206:200,{'content-type':isV?'video/webm':'audio/webm','accept-ranges':'bytes','content-length':e-s+1,...(m?{'content-range':`bytes ${s}-${e}/${A.length}`}:{})})
  for(let i=s;i<=e&&!gone;i+=60000){r.write(A.subarray(i,Math.min(i+60000,e+1)));await w(isV?5:SLOW)} return r.end()}
 if(p==='/api/comments')return j({comments:[]})
 if(p==='/api/connect/events'){r.writeHead(200,{'content-type':'text/event-stream'});r.write(':\n\n');return}
 if(p==='/api/auth/status')return j({needsSetup:false,user:{id:1,username:'t',isAdmin:true,createdAt:'',canDownload:true,downloadQuotaMb:null,passwordChangeRequired:false}})
 if(p==='/api/music/likes')return j(tracks)
 if(p==='/api/music/playlists/1')return j({id:1,name:'big',entries:tracks.map((track,i)=>({id:i,position:i,track}))})
 if(p==='/api/connect')return j({devices:[]})
 if(p==='/api/podcasts/subscriptions')return j({subscriptions:[]})
 if(p==='/api/music/playlists'&&q.method==='POST')return j({id:1})
 j([])}).listen(PORT)
