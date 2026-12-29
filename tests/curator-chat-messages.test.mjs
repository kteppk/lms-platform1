import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {createDatabase} from '../server/db.mjs';
import {createChatPhotoHandler} from '../server/chat-photos.mjs';

let pg,db,photo,document;
const user=['admin','curator','student'];
const jpeg=Buffer.from([255,216,255,224,255,217]);
const rpc=async(name,params)=>{
  const {data,error}=await db.rpc(name,params);
  if(error)throw Object.assign(Error(error.message),{code:error.code});
  return data;
};
const send=(p_user,p_client_id,p_body,p_reply=null,p_photos=[])=>rpc('send_curator_message_with_photos',{p_user,p_client_id,p_body,p_reply,p_photos});
const read=(p_user,p_id)=>rpc('get_curator_message',{p_user,p_id});
const change=(p_user,p_id,p_revision,p_body,p_delete=false)=>rpc('change_curator_message',{p_user,p_id,p_revision,p_body,p_delete});
const getPhoto=(id,actor='')=>photo(new Request('https://platform.test/storage/v1/chat-photo/'+id,{headers:{'Test-Actor':actor}}),id);

before(async()=>{
  pg=new PGlite();
  await pg.exec('create role anon;create role authenticated;create role service_role bypassrls;create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);');
  for(const name of (await fs.readdir('supabase/migrations')).sort())await pg.exec(await fs.readFile('supabase/migrations/'+name,'utf8'));
  for(const id of user)await pg.query('insert into public.profiles(id,name,email) values($1,$1,$2)',[id,id+'@example.test']);
  await pg.exec("update public.account_roles set role=user_id; set role service_role;");
  db=createDatabase(pg);
  photo=createChatPhotoHandler({pool:pg,identify:async req=>req.headers.get('Test-Actor')?{uid:req.headers.get('Test-Actor')}:null});
  document=createChatPhotoHandler({pool:pg,document:true,identify:async req=>req.headers.get('Test-Actor')?{uid:req.headers.get('Test-Actor')}:null});
});
after(async()=>pg?.close());

test('photo-only messages, reply previews and edits are private and preserve history',async()=>{
  const {id}=await send('curator','photo-only','',null,[jpeg.toString('base64')]);
  assert.equal((await send('curator','photo-only','',null,[jpeg.toString('base64')])).id,id);
  const attached=await read('admin',id);
  assert.deepEqual((await rpc('curator_chat_summary',{p_user:'admin'})).latestIncoming,{id,authorName:'curator',preview:'Фотография'});
  assert.equal(attached.photos.length,1);
  const [file]=attached.photos;
  assert.equal((await getPhoto(file)).status,404);
  assert.equal((await getPhoto(file,'student')).status,404);
  const response=await getPhoto(file,'admin');
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),jpeg);
  const reply=await send('admin','reply','Вижу фотографию',id);
  await assert.rejects(change('admin',id,'0','Новый текст'),{code:'42501'});
  await assert.rejects(change('admin',id,'0',null,true),{code:'42501'});
  await assert.rejects(read('student',id),{code:'42501'});
  const edited=await change('curator',id,'0','Подпись');
  assert.ok(edited.edited_at);
  await assert.rejects(change('curator',id,'0','Устаревший текст'),{code:'PT409'});
  assert.equal((await read('admin',reply.id)).reply.body,'Подпись');
  const newData=await rpc('curator_chat_page',{p_user:'admin',p_before:null,p_after:reply.id,p_revision:'0'});
  assert.deepEqual(newData.rows,[]);
  assert.equal(newData.changes[0].body,'Подпись');
  const deleted=await change('curator',id,edited.revision,null,true);
  assert.ok(deleted.deleted_at);
  assert.equal(deleted.body,'');
  assert.deepEqual(deleted.photos,[]);
  assert.equal((await read('admin',reply.id)).reply.body,'');
  assert.equal((await getPhoto(file,'admin')).status,404);
  const history=await rpc('notification_feed',{p_user_id:'admin',p_offset:0});
  assert.ok(!history.rows.some(n=>n.category==='chat'&&n.context.messageId===id));
});

test('failed image or reply sends are atomic',async()=>{
  await assert.rejects(send('curator','bad-jpeg','',null,['/9j/AA==']),{code:'22023'});
  await assert.rejects(send('curator','bad-reply','Ответ','999999999'),{code:'P0002'});
  const {rows}=await pg.query("select id from public.curator_messages where client_id in ('bad-jpeg','bad-reply')");
  assert.equal(rows.length,0);
});

test('group context, search, pins and reactions use the same private history',async()=>{
  const {rows:[original]}=await pg.query("insert into public.curator_messages(author_id,body,client_id,created_at) values('curator','Старый баг https://example.test/issue','old-issue','2026-10-12T02:00:00Z') returning id::text");
  await pg.query("insert into public.curator_messages(author_id,body,client_id) select 'admin','Сообщение '||i,'context-'||i from generate_series(1,65) i");
  const query={p_user:'curator',p_query:'баг',p_offset:0,p_author:'curator',p_day:'2026-10-12'};
  const search=await rpc('curator_chat_search',query);
  assert.equal(search.total,1);
  assert.equal(search.rows[0].id,original.id);
  assert.equal((await rpc('curator_chat_search',{...query,p_attachment:'photos'})).total,0);
  const surrounding=await rpc('curator_chat_context',{p_user:'admin',p_id:original.id});
  assert.ok(surrounding.rows.some(row=>row.id===original.id));
  assert.equal(surrounding.hasNewer,true);
  await assert.rejects(rpc('set_curator_chat_pin',{p_user:'curator',p_id:original.id}),{code:'42501'});
  await rpc('set_curator_chat_pin',{p_user:'admin',p_id:original.id});
  assert.equal((await rpc('curator_chat_overview',{p_user:'curator'})).pin.id,original.id);
  const reacted=await rpc('set_curator_chat_reaction',{p_user:'curator',p_id:original.id,p_emoji:'👍'});
  assert.deepEqual(reacted.reactions,{'👍':1});
  assert.equal(reacted.myReaction,'👍');
  assert.equal((await read('admin',original.id)).myReaction,null);
  assert.equal((await rpc('set_curator_chat_reaction',{p_user:'curator',p_id:original.id,p_emoji:'👍'})).revision,reacted.revision);
  assert.deepEqual((await rpc('set_curator_chat_reaction',{p_user:'curator',p_id:original.id,p_emoji:null})).reactions,{});
  const before=await read('curator',original.id);
  await change('curator',original.id,before.revision,null,true);
  assert.equal((await rpc('curator_chat_overview',{p_user:'admin'})).pin,null);
  await assert.rejects(rpc('curator_chat_context',{p_user:'admin',p_id:original.id}),{code:'P0002'});
  assert.equal((await rpc('curator_chat_search',query)).total,0);
  for(const [name,args] of [
    ['curator_chat_context',{p_id:original.id}],['curator_chat_search',{p_query:'баг',p_offset:0}],
    ['curator_chat_overview',{}],['set_curator_chat_pin',{p_id:null}],
    ['set_curator_chat_reaction',{p_id:original.id,p_emoji:'👍'}],['curator_chat_details',{p_kind:'members',p_offset:0}]
  ])await assert.rejects(rpc(name,{p_user:'student',...args}),{code:'42501'});
});

test('document-only retry is atomic and private; the group lists permitted members, photos, files and links',async()=>{
  const file=Buffer.from('Описание бага');
  const draft={p_user:'curator',p_client_id:'document-retry',p_body:'',p_reply:null,p_photos:[],
    p_document:{name:'Инструкция.txt',mime:'text/plain',data:file.toString('base64')}};
  const first=await rpc('send_curator_message_with_attachments',draft);
  const repeated=await rpc('send_curator_message_with_attachments',draft);
  assert.equal(repeated.id,first.id);
  const item=(await read('admin',first.id)).document;
  assert.equal(item.name,'Инструкция.txt');
  assert.equal((await rpc('curator_chat_summary',{p_user:'admin'})).latestIncoming.preview,'Документ');
  const get=(actor='')=>document(new Request('https://platform.test/storage/v1/chat-document/'+item.id,{headers:{'Test-Actor':actor}}),item.id);
  assert.equal((await get()).status,404);
  assert.equal((await get('student')).status,404);
  const response=await get('curator');
  assert.match(response.headers.get('content-disposition'),/^attachment;/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),file);
  await assert.rejects(rpc('send_curator_message_with_attachments',{...draft,p_client_id:'forged-document',
    p_document:{name:'forged.pdf',mime:'application/pdf',data:file.toString('base64')}}),{code:'22023'});
  assert.equal((await pg.query("select count(*)::int as n from public.curator_messages where client_id='forged-document'")).rows[0].n,0);
  const attachment=await send('curator','listed-photo','Ссылка https://example.test/current',null,[jpeg.toString('base64')]);
  const details=kind=>rpc('curator_chat_details',{p_user:'admin',p_kind:kind,p_offset:0});
  assert.deepEqual((await details('members')).rows.map(row=>row.id),['admin','curator']);
  assert.ok((await details('photos')).rows.some(row=>row.messageId===attachment.id));
  assert.ok((await details('links')).rows.some(row=>row.url==='https://example.test/current'));
  assert.ok((await details('files')).rows.some(row=>row.id===item.id));
  const edited=await change('curator',first.id,'0','Документ с подписью');
  assert.equal(edited.document.id,item.id);
  await change('curator',first.id,edited.revision,null,true);
  assert.equal((await get('admin')).status,404);
});
