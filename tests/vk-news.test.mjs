import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
import {PGlite} from '@electric-sql/pglite';
import {createVKNews,normalizePost,photoURL,downloadPhoto,preparePhoto} from '../server/vk-news.mjs';
let db,pool;const groupId=123,secret='test-secret',confirmation='confirm-code';
const post={owner_id:-123,id:1,date:1700000000,text:'Публикация',attachments:[]};
const photo=i=>({type:'photo',photo:{sizes:[{url:`https://sun.userapi.com/${i}.jpg`,width:1600,height:1200}]}});
before(async()=>{
 db=new PGlite();await db.exec('create role anon;create role authenticated;create role service_role;create table news_posts(id text primary key default gen_random_uuid()::text,channel text,kind text,title text,body text,source_key text unique,published_at timestamptz,hidden_at timestamptz,updated_at timestamptz,revision integer not null default 0);create table news_post_photos(id uuid default gen_random_uuid(),post_id text references news_posts(id),position smallint check(position between 1 and 4),content bytea);');
 for(const migration of ['20261204000200_vk_news.sql','20261204000300_vk_news_reconciliation.sql']){
  await db.exec(await fs.readFile(`supabase/migrations/${migration}`,'utf8'));
 }
 pool={query:(...args)=>db.query(...args),connect:async()=>({query:(...args)=>db.query(...args),release(){}})};
});
after(async()=>db.close());
const request=event=>new Request('https://example.test/integrations/vk/callback',{method:'POST',body:JSON.stringify({group_id:groupId,secret,...event})});
test('callback validates community and secret and confirms without queue writes',async()=>{
 const vk=createVKNews({pool,groupId,secret,confirmation});
 assert.equal(await (await vk.handle(request({type:'confirmation'}))).text(),confirmation);
 assert.equal((await vk.handle(request({type:'confirmation',secret:'wrong'}))).status,403);
 assert.equal((await vk.handle(request({type:'confirmation',group_id:124}))).status,403);
 assert.equal((await vk.handle(new Request('https://example.test'))).status,405);
 assert.equal((await vk.handle(request(null))).status,200);
});
test('confirmation before setting the secret does not enable post imports',async()=>{
 const vk=createVKNews({groupId,confirmation,pool:{query(){throw Error('Database access');}}});
 assert.equal(await (await vk.handle(request({type:'confirmation',secret:undefined}))).text(),confirmation);
 assert.equal((await vk.handle(request({type:'confirmation',group_id:124}))).status,403);
 assert.equal((await vk.handle(request({type:'wall_post_new',object:post}))).status,403);
 await vk.tick();
});
test('all photos including reposts, video excluded and untrusted URLs rejected',()=>{
 const p=normalizePost({...post,attachments:[...Array.from({length:12},(_,i)=>photo(i)),{type:'video',video:{url:'https://example.test/movie.mp4'}}],copy_history:[{text:'Репост',attachments:[photo(20)]}]},groupId);
 assert.equal(p.photos.length,13);assert.ok(p.body.includes('Репост'));assert.ok(!JSON.stringify(p).includes('movie'));
 for(const url of ['http://sun.userapi.com/a','https://userapi.com.evil.test/a','https://localhost/a','https://sun.userapi.com:888/a','https://u:p@sun.userapi.com/a'])assert.throws(()=>photoURL(url));
});
test('durable import is atomic, retries photo failures and deduplicates delivery',async()=>{
 let fail=true;const urls=[];
 const vk=createVKNews({pool,groupId,secret,confirmation,onError(){},fetcher:async url=>{urls.push(url);if(fail)throw Error('offline');return new Response(Buffer.from([255,216,255,217]),{headers:{'Content-Type':'image/jpeg'}});},prepare:async input=>input});
 const event={type:'wall_post_new',object:{...post,attachments:[...Array.from({length:8},(_,i)=>photo(i)),{type:'video',video:{url:'https://example.test/video'}}]}};
 assert.equal((await vk.handle(request(event))).status,200);await vk.handle(request(event));
 assert.equal((await db.query('select * from vk_news_jobs')).rows.length,1);
 await vk.tick();assert.equal((await db.query('select * from news_posts')).rows.length,0);
 fail=false;await db.exec('update vk_news_jobs set next_attempt_at=now()');await vk.tick();
 assert.equal((await db.query('select * from news_posts')).rows.length,1);
 assert.equal((await db.query('select * from news_post_photos')).rows.length,8);
 assert.ok(urls.every(u=>u.includes('userapi.com')));
 await vk.handle(request(event));await vk.tick();assert.equal((await db.query('select * from news_post_photos')).rows.length,8);
 assert.equal((await db.query('select payload from vk_news_jobs')).rows[0].payload,null);
});
test('download rejects wrong MIME, redirects and oversized streaming responses',async()=>{
 await assert.rejects(downloadPhoto('https://sun.userapi.com/a',async()=>new Response('video',{headers:{'Content-Type':'video/mp4'}})));
 await assert.rejects(downloadPhoto('https://sun.userapi.com/a',async()=>new Response('image',{headers:{'Content-Type':'image/jpeg','Content-Length':String(21*1024*1024)}})));
 await assert.rejects(downloadPhoto('https://sun.userapi.com/a',async()=>new Response(new Uint8Array(21*1024*1024),{headers:{'Content-Type':'image/jpeg'}})));
});
test('real image processing emits a small JPEG and rejects non-images',async()=>{
 const sharp=createRequire(new URL('../server/package.json',import.meta.url))('sharp');
 const image=await sharp({create:{width:1800,height:1200,channels:3,background:'#345678'}}).png().toBuffer();
 const jpeg=await preparePhoto(image);assert.ok(jpeg.length<=143360);assert.equal(jpeg.readUInt16BE(0),0xffd8);
 await assert.rejects(preparePhoto(Buffer.from('not an image')));
});

test('database photo failure rolls back the post, survives a new worker, and hidden posts stay hidden',async()=>{
 let fail=true;
 const brokenPool={...pool,connect:async()=>({query:async(sql,args)=>{if(fail&&sql.startsWith('insert into public.news_post_photos'))throw Error('disk error');return db.query(sql,args);},release(){}})};
 const options={pool:brokenPool,groupId,secret,confirmation,onError(){},fetcher:async()=>new Response(Buffer.from([255,216,255,217]),{headers:{'Content-Type':'image/jpeg'}}),prepare:async v=>v};
 let vk=createVKNews(options);
 const event={type:'wall_post_new',object:{...post,id:2,attachments:[photo(30),photo(31)]}};
 await vk.handle(request(event));await vk.tick();
 assert.equal((await db.query("select * from news_posts where source_key='vk:123:2'")).rows.length,0);
 fail=false;await db.exec('update vk_news_jobs set next_attempt_at=now() where finished_at is null');
 vk=createVKNews(options);await vk.tick();
 assert.equal((await db.query("select * from news_posts where source_key='vk:123:2'")).rows.length,1);
 await db.exec("update news_posts set hidden_at=now() where source_key='vk:123:2';update vk_news_jobs set finished_at=null,next_attempt_at=now() where source_key='vk:123:2'");
 await vk.tick();assert.ok((await db.query("select hidden_at from news_posts where source_key='vk:123:2'")).rows[0].hidden_at);
});
test('video-only posts are acknowledged without queueing, oversized callbacks fail before persistence',async()=>{
 const vk=createVKNews({pool,groupId,secret,confirmation});
 const count=(await db.query('select count(*)::int as n from vk_news_jobs')).rows[0].n;
 assert.equal((await vk.handle(request({type:'wall_post_new',object:{...post,id:3,text:'',attachments:[{type:'video',video:{}}]}}))).status,200);
 assert.equal((await db.query('select count(*)::int as n from vk_news_jobs')).rows[0].n,count);
 assert.equal((await vk.handle(new Request('https://example.test',{method:'POST',body:' '.repeat(1024*1024+1)}))).status,413);
});

const sourceKey=id=>`vk:${groupId}:${id}`;
const readNews=async id=>(await db.query('select * from news_posts where source_key=$1',[sourceKey(id)])).rows[0];
const readPhotos=async id=>(await db.query('select id,position,content from news_post_photos where post_id=$1 order by position',[id])).rows;
const due=async id=>db.query("update vk_news_jobs set checked_at=now()-interval '6 minutes' where source_key=$1",[sourceKey(id)]);
const missing=async id=>(await db.query('select missing_checks from vk_news_jobs where source_key=$1',[sourceKey(id)])).rows[0].missing_checks;

function syncFixture({photoUnavailable=()=>false}={}){
 const records=new Map(),downloads=[];
 let override;
 const vk=createVKNews({pool,groupId,secret,confirmation,accessToken:'fake-read-token',onSyncError(){},
  apiFetcher:async(url,params)=>{
   assert.equal(url,'https://api.vk.com/method/wall.getById');
   assert.equal(params.method,'POST');
   assert.equal(params.body.get('access_token'),'fake-read-token');
   const ids=params.body.get('posts').split(',').map(key=>{
    assert.match(key,/^-123_\d+$/);
    return Number(key.split('_')[1]);
   });
   return override??Response.json({response:{items:ids.flatMap(id=>records.get(id)??[])}});
  },
  fetcher:async url=>{
   downloads.push(url);
   if(photoUnavailable(url))return new Response(null,{status:503});
   return new Response(url,{headers:{'Content-Type':'image/jpeg'}});
  },prepare:async input=>input
 });
 return {vk,records,downloads,overrideResponse:value=>{override=value;}};
}

test('VK reconciliation updates existing text and photos, keeping original date and ID',async()=>{
 const {vk,records,downloads}=syncFixture();
 const id=10;
 const original={...post,id,attachments:[photo(40),photo(41)]};
 records.set(1,{...post,attachments:Array.from({length:8},(_,i)=>photo(i))});
 records.set(id,original);
 await vk.handle(request({type:'wall_post_new',object:original}));
 await vk.tick();
 const initial=await readNews(id);
 const originalPhotos=await readPhotos(initial.id);
 downloads.length=0;
 records.set(id,{...original,text:'Исправленный заголовок\nИсправленный текст'});
 await vk.reconcile();
 const edited=await readNews(id);
 assert.equal(edited.id,initial.id);
 assert.deepEqual(edited.published_at,initial.published_at);
 assert.equal(edited.title,'Исправленный заголовок');
 assert.match(edited.body,/Исправленный текст/);
 assert.equal(edited.revision,1);
 assert.deepEqual(await readPhotos(initial.id),originalPhotos);
 assert.equal(downloads.length,0);

 records.set(id,{...records.get(id),attachments:[photo(42),photo(41)]});
 await vk.reconcile();
 assert.equal((await readNews(id)).revision,1);
 await due(id);
 await vk.reconcile();
 const updatedPhotos=await readPhotos(initial.id);
 assert.deepEqual(updatedPhotos.map(row=>Buffer.from(row.content).toString()),['https://sun.userapi.com/42.jpg','https://sun.userapi.com/41.jpg']);
 assert.equal((await readNews(id)).revision,2);

 await db.query('update news_posts set title=$1 where id=$2',['Ручной заголовок',initial.id]);
 await due(id);
 await vk.reconcile();
 assert.equal((await readNews(id)).title,'Ручной заголовок');
 assert.equal((await readNews(id)).revision,2);
 assert.equal(downloads.length,2);
});

test('VK reconciliation removes only confirmed deletions and ignores failed API reads',async()=>{
 const {vk,records,overrideResponse}=syncFixture();
 const explicit={...post,id:11,attachments:[photo(45)]};
 const missingPost={...post,id:12,attachments:[photo(46)]};
 const hidden={...post,id:13,attachments:[]};
 for(const item of [explicit,missingPost,hidden])await vk.handle(request({type:'wall_post_new',object:item}));
 await vk.tick();
 await db.query('update news_posts set hidden_at=now() where source_key=$1',[sourceKey(hidden.id)]);
 records.set(hidden.id,{...hidden,text:'Правка скрытого поста'});
 records.set(explicit.id,{owner_id:-123,id:explicit.id,is_deleted:true});
 await vk.reconcile();
 const removed=await readNews(explicit.id);
 assert.ok(removed.hidden_at);
 assert.deepEqual(await readPhotos(removed.id),[]);
 assert.equal(await missing(missingPost.id),1);
 assert.equal((await readNews(missingPost.id)).hidden_at,null);

 await due(missingPost.id);
 overrideResponse(Response.json({error:{error_code:5}}));
 await vk.reconcile();
 assert.equal(await missing(missingPost.id),1);
 overrideResponse(Response.json({response:{items:[{...missingPost,owner_id:-999}]}}));
 await vk.reconcile();
 assert.equal(await missing(missingPost.id),1);
 assert.equal((await readNews(missingPost.id)).hidden_at,null);

 overrideResponse(undefined);
 records.set(missingPost.id,missingPost);
 await vk.reconcile();
 assert.equal(await missing(missingPost.id),0);
 records.delete(missingPost.id);
 await due(missingPost.id);
 await vk.reconcile();
 assert.equal((await readNews(missingPost.id)).hidden_at,null);
 await due(missingPost.id);
 await vk.reconcile();
 assert.ok((await readNews(missingPost.id)).hidden_at);
 assert.equal((await readNews(hidden.id)).title,hidden.text);
 await vk.handle(request({type:'wall_post_new',object:missingPost}));
 await vk.tick();
 assert.ok((await readNews(missingPost.id)).hidden_at);
});

test('a failed photo refresh retains the original article and retries legacy imports',async()=>{
 let unavailable=true;
 const {vk,records}=syncFixture({photoUnavailable:url=>unavailable&&url.endsWith('/50.jpg')});
 const original={...post,id:14,attachments:[photo(49)]};
 await vk.handle(request({type:'wall_post_new',object:original}));
 await vk.tick();
 const initial=await readNews(original.id);
 const initialPhotos=await readPhotos(initial.id);
 await db.query('update vk_news_jobs set vk_text_hash=null,vk_photo_hash=null where source_key=$1',[sourceKey(original.id)]);
 records.set(original.id,{...original,text:'Исправление старой записи',attachments:[photo(50)]});
 await vk.reconcile();
 assert.deepEqual(await readNews(original.id),initial);
 assert.deepEqual(await readPhotos(initial.id),initialPhotos);
 unavailable=false;
 await due(original.id);
 await vk.reconcile();
 assert.equal((await readNews(original.id)).title,'Исправление старой записи');
 assert.match(Buffer.from((await readPhotos(initial.id))[0].content).toString(),/\/50\.jpg$/);
});
