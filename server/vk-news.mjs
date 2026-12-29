import {createHash,timingSafeEqual,randomUUID} from 'node:crypto';
const MAX_INPUT=1024*1024,MAX_IMAGE=20*1024*1024;
const VK_API_VERSION='5.199';
const equal=(a,b)=>typeof a==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export function photoURL(value){
 const u=new URL(value);
 if(u.protocol!=='https:'||u.port||u.username||u.password||!/(^|\.)(userapi\.com|vkuserphoto\.ru|vkuserphoto\.com)$/.test(u.hostname))throw Error('photo-host');
 return u.href;
}
export function normalizePost(post,groupId){
 if(!post||post.owner_id!==-groupId||!Number.isSafeInteger(post.id)||post.id<=0||!Number.isSafeInteger(post.date)||post.date<=0)throw Error('post');
 const photos=[],photoKeys=[],texts=[];
 function collect(item,depth=0){
  if(depth>10)throw Error('repost-depth');
  if(typeof item.text==='string'&&item.text.trim())texts.push(item.text.trim().replace(/\[(?:id\d+|club\d+|public\d+)\|([^\]]+)\]/g,'$1'));
  for(const a of item.attachments??[]){
   if(a.type!=='photo')continue;
   const sizes=(a.photo?.sizes??[]).filter(s=>typeof s.url==='string').sort((a,b)=>(b.width*b.height)-(a.width*a.height));
   if(!sizes.length)throw Error('photo-missing');
   const url=photoURL(sizes[0].url);
   photos.push(url);
   const {owner_id:ownerId,id}=a.photo;
   photoKeys.push(Number.isSafeInteger(ownerId)&&Number.isSafeInteger(id)?`${ownerId}_${id}`:new URL(url).pathname);
  }
  for(const copy of item.copy_history??[])collect(copy,depth+1);
 }
 collect(post);
 const source=`https://vk.ru/wall-${groupId}_${post.id}`,body=texts.join('\n\n');
 if(body.length>19500)throw Error('text-too-long');
 return {hasContent:Boolean(body||photos.length),key:`vk:${groupId}:${post.id}`,title:(body.split('\n')[0]||'Новость из сообщества ВКонтакте').slice(0,200),body:(body?body+'\n\n':'')+'Оригинал ВКонтакте: '+source,date:new Date(post.date*1000).toISOString(),photos,photoKeys};
}

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const textHash=post=>hash([post.title,post.body]);
const photoHash=post=>hash(post.photoKeys??post.photos.map(url=>new URL(url).pathname));

async function fetchWallPosts(groupId,ids,accessToken,fetcher){
 const response=await fetcher('https://api.vk.com/method/wall.getById',{
  method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
  body:new URLSearchParams({posts:ids.map(id=>`-${groupId}_${id}`).join(','),extended:'0',copy_history_depth:'10',v:VK_API_VERSION,access_token:accessToken})
 });
 if(!response.ok)throw Error('VK HTTP error');
 const data=await response.json();
 const items=data?.response?.items;
 if(data?.error||!Array.isArray(items))throw Error('VK API error or invalid response');
 const requested=new Set(ids),posts=new Map();
 for(const item of items){
  if(item?.owner_id!==-groupId||!requested.has(item.id)||posts.has(item.id))throw Error('Unexpected VK post');
  posts.set(item.id,item);
 }
 return posts;
}

async function replacePhotos(client,postId,images){
 await client.query('delete from public.news_post_photos where post_id=$1',[postId]);
 for(const [index,image] of images.entries()){
  await client.query('insert into public.news_post_photos(post_id,position,content) values($1,$2,$3)',[postId,index+1,image]);
 }
}
export async function downloadPhoto(url,fetcher=fetch){
 const response=await fetcher(photoURL(url),{redirect:'error',signal:AbortSignal.timeout(20000)});
 if(!response.ok||!/^image\/(jpeg|png|webp)(;|$)/i.test(response.headers.get('content-type')||'')||Number(response.headers.get('content-length'))>MAX_IMAGE){await response.body?.cancel();throw Error('photo-response');}
 const chunks=[];let total=0;const reader=response.body.getReader();
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>MAX_IMAGE)throw Error('photo-size');chunks.push(value);}}catch(e){await reader.cancel();throw e;}finally{reader.releaseLock();}
 return Buffer.concat(chunks);
}
export async function preparePhoto(input){
 const {default:sharp}=await import('sharp');
 const metadata=await sharp(input,{limitInputPixels:40000000}).metadata();
 if(!['jpeg','png','webp'].includes(metadata.format))throw Error('photo-format');
 for(const size of [1600,1200,900,650]){
  const result=await sharp(input,{limitInputPixels:40000000}).rotate().resize({width:size,height:size,fit:'inside',withoutEnlargement:true}).flatten({background:'#ffffff'}).jpeg({quality:72}).toBuffer();
  if(result.length<=143360)return result;
 }
 throw Error('photo-compression');
}
export function createVKNews({pool,groupId,secret,confirmation,accessToken,fetcher=fetch,apiFetcher=fetch,prepare=preparePhoto,onError=()=>console.error('VK news import failed; see vk_news_jobs'),onSyncError=()=>console.error('VK news reconciliation failed; check VK API access and image availability')}){
 const enabled=Boolean(groupId||secret||confirmation);groupId=Number(groupId);
 if(enabled&&(!Number.isSafeInteger(groupId)||groupId<=0||!confirmation))throw Error('Incomplete VK configuration');
 const reply=(body,status=200)=>new Response(body,{status,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});
 async function handle(request){
  if(!enabled)return reply('disabled',404);
  if(request.method!=='POST')return reply('method',405);
  let event;
  try{
   const reader=request.body.getReader(),chunks=[];let size=0;
   try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>MAX_INPUT){await reader.cancel();return reply('too large',413);}chunks.push(value);}}finally{reader.releaseLock();}
   event=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }catch{return reply('invalid json',400);}
  if(!event||event.group_id!==groupId)return reply('forbidden',403);
  if(event.type==='confirmation'&&!secret)return reply(confirmation);
  if(!secret||!equal(event.secret,secret))return reply('forbidden',403);
  if(event.type==='confirmation')return reply(confirmation);
  if(event.type!=='wall_post_new')return reply('ok');
  let post;try{post=normalizePost(event.object,groupId);}catch{return reply('invalid post',400);}
  if(!post.hasContent)return reply('ok');
  // Only normalized text and photo URLs enter the durable queue; no video metadata.
  try{await pool.query('insert into public.vk_news_jobs(source_key,payload) values($1,$2::jsonb) on conflict(source_key) do nothing',[post.key,JSON.stringify(post)]);return reply('ok');}catch{onError();return reply('retry',503);}
 }
 let busy=false;
 async function tick(){
  if(!secret||busy)return;busy=true;
  try{for(let count=0;count<5;count++){
   const lease=randomUUID();
   const {rows}=await pool.query(`update public.vk_news_jobs set lease=$1,locked_until=now()+interval '10 minutes',attempts=attempts+1
    where source_key=(select source_key from public.vk_news_jobs where finished_at is null and next_attempt_at<=now() and (locked_until is null or locked_until<now()) order by next_attempt_at limit 1 for update skip locked) returning *`,[lease]);
   if(!rows.length)break;const job=rows[0];
   try{
    const existing=await pool.query('select id from public.news_posts where source_key=$1',[job.source_key]);
    let imported=false;
    if(!existing.rows.length){
     const images=[];
     for(const url of job.payload.photos){
      const renewed=await pool.query("update public.vk_news_jobs set locked_until=now()+interval '10 minutes' where source_key=$1 and lease=$2 returning source_key",[job.source_key,lease]);
      if(!renewed.rows.length)throw Error('lease-lost');
      images.push(await prepare(await downloadPhoto(url,fetcher)));
     }
     const client=await pool.connect();
     try{
      await client.query('begin');
      const owned=await client.query('select source_key from public.vk_news_jobs where source_key=$1 and lease=$2 for update',[job.source_key,lease]);
      if(!owned.rows.length)throw Error('lease-lost');
      const inserted=await client.query(`insert into public.news_posts(channel,kind,title,body,source_key,published_at) values('college','news',$1,$2,$3,$4) on conflict(source_key) do nothing returning id`,[job.payload.title,job.payload.body,job.source_key,job.payload.date]);
      if(inserted.rows.length)for(let i=0;i<images.length;i++)await client.query('insert into public.news_post_photos(post_id,position,content) values($1,$2,$3)',[inserted.rows[0].id,i+1,images[i]]);
      await client.query('commit');
      imported=Boolean(inserted.rows.length);
     }catch(e){await client.query('rollback');throw e;}finally{client.release();}
    }
    await pool.query(`update public.vk_news_jobs set finished_at=now(),payload=null,locked_until=null,last_error=null,
      vk_text_hash=case when $3 then $4 else vk_text_hash end,vk_photo_hash=case when $3 then $5 else vk_photo_hash end
      where source_key=$1 and lease=$2`,[job.source_key,lease,imported,imported?textHash(job.payload):null,imported?photoHash(job.payload):null]);
   }catch{
    await pool.query("update public.vk_news_jobs set locked_until=null,next_attempt_at=now()+least(attempts,60)*interval '1 minute',last_error='Import failed: check photo availability, image processor and database' where source_key=$1 and lease=$2",[job.source_key,lease]);onError();
   }
  }}catch{onError();}finally{busy=false;}
 }

 let syncing=false;
 async function reconcile(){
  if(!enabled||!accessToken||syncing)return;
  syncing=true;
  try{
   const {rows}=await pool.query(`select j.source_key,j.checked_at::text,j.missing_checks,j.vk_text_hash,j.vk_photo_hash,
      split_part(j.source_key,':',3)::bigint as vk_id,n.id
    from public.vk_news_jobs j join public.news_posts n using(source_key)
    where j.finished_at is not null and n.hidden_at is null and j.source_key like $1
      and (j.checked_at is null or j.checked_at<=now()-interval '5 minutes')
    order by j.checked_at nulls first,j.source_key limit 20`,[`vk:${groupId}:%`]);
   if(!rows.length)return;
   const posts=await fetchWallPosts(groupId,rows.map(row=>Number(row.vk_id)),accessToken,apiFetcher);
   for(const row of rows){
    try{
     await reconcilePost(row,posts.get(Number(row.vk_id)));
    }catch{
     onSyncError();
     // Keep failed posts eligible for later retry without blocking the rest of the batch.
     await pool.query('update public.vk_news_jobs set checked_at=now() where source_key=$1 and checked_at is not distinct from $2::timestamptz',[row.source_key,row.checked_at]);
    }
   }
  }catch{onSyncError();}finally{syncing=false;}
 }

 async function reconcilePost(row,item){
  const missingChecks=item?0:row.missing_checks+1;
  // An absent entry can be transient. An explicit deletion needs only one read.
  const deleted=item?.is_deleted===true||item?.is_deleted===1||missingChecks>=2;
  const post=item&&!deleted?normalizePost(item,groupId):null;
  const nextTextHash=post?textHash(post):row.vk_text_hash;
  const nextPhotoHash=post?photoHash(post):row.vk_photo_hash;
  const changedText=post&&nextTextHash!==row.vk_text_hash;
  const changedPhotos=post&&nextPhotoHash!==row.vk_photo_hash;
  const images=[];
  if(changedPhotos){
   for(const url of post.photos)images.push(await prepare(await downloadPhoto(url,fetcher)));
  }
  const client=await pool.connect();
  try{
   await client.query('begin');
   const check=await client.query(`update public.vk_news_jobs set checked_at=now(),missing_checks=$2,vk_text_hash=$3,vk_photo_hash=$4
    where source_key=$1 and checked_at is not distinct from $5::timestamptz returning source_key`,[row.source_key,missingChecks,nextTextHash,nextPhotoHash,row.checked_at]);
   if(check.rows.length&&(deleted||changedText||changedPhotos)){
    const {rows}=deleted
     ?await client.query('update public.news_posts set hidden_at=now(),updated_at=now(),revision=revision+1 where id=$1 and hidden_at is null returning id',[row.id])
     :await client.query(`update public.news_posts set title=coalesce($2,title),body=coalesce($3,body),updated_at=now(),revision=revision+1
      where id=$1 and hidden_at is null returning id`,[row.id,changedText?post.title:null,changedText?post.body:null]);
    if(rows.length&&(deleted||changedPhotos))await replacePhotos(client,row.id,images);
   }
   await client.query('commit');
  }catch(e){await client.query('rollback');throw e;}finally{client.release();}
 }

 return {handle,tick,reconcile};
}
