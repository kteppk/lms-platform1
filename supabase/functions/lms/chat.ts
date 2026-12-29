import type {SupabaseClient} from 'npm:@supabase/supabase-js@2.89.0';
import {ApiError,dataOf,id,text,invalid} from './shared.ts';
import type {Actor,Input} from './shared.ts';
export async function chatAction(db:SupabaseClient,actor:Actor,action:unknown,input:Input){
 if(!['listCuratorMessages','sendCuratorMessage','getCuratorChatSummary','markCuratorChatRead','getCuratorMessage',
   'editCuratorMessage','deleteCuratorMessage','getCuratorChatOverview','getCuratorChatContext',
   'searchCuratorChat','getCuratorChatDetails','setCuratorChatPin','setCuratorChatReaction'].includes(String(action)))return null;
 if(!['admin','curator'].includes(actor.role))throw new ApiError(403,'permission-denied','Чат доступен только сапёрам и администрации.');
 const cursor=(v:unknown)=>{if(v==null)return null;if(typeof v!=='string'||!/^\d{1,18}$/.test(v))invalid('Некорректная страница.');return v;};
 const offset=()=>{const value=input.offset??0;if(typeof value!=='number'||!Number.isInteger(value)||value<0||value>1_000_000)invalid('Некорректная страница.');return value;};
 if(action==='getCuratorChatSummary')return {data:await dataOf(db.rpc('curator_chat_summary',{p_user:actor.uid}))};
 if(action==='getCuratorChatOverview')return {data:await dataOf(db.rpc('curator_chat_overview',{p_user:actor.uid}))};
 if(action==='searchCuratorChat'){
   const day=input.day==null?null:text(input.day,10,'Дата');
   if(day!==null&&!/^\d{4}-\d{2}-\d{2}$/.test(day))invalid('Укажите дату в календаре.');
   return {data:await dataOf(db.rpc('curator_chat_search',{p_user:actor.uid,p_query:text(input.query,100,'Поиск'),p_offset:offset(),
     p_author:input.author==null?null:id(input.author),p_day:day,p_attachment:input.attachment==null?null:text(input.attachment,6,'Вложение')}))};
 }
 if(action==='getCuratorChatDetails')return {data:await dataOf(db.rpc('curator_chat_details',{p_user:actor.uid,p_kind:text(input.kind,10,'Раздел'),p_offset:offset()}))};
 if(action==='setCuratorChatPin')return {data:await dataOf(db.rpc('set_curator_chat_pin',{p_user:actor.uid,p_id:cursor(input.messageId)}))};
 if(action==='markCuratorChatRead'){const messageId=cursor(input.messageId);if(messageId===null)invalid('Укажите прочитанное сообщение.');return {data:await dataOf(db.rpc('read_curator_chat',{p_user:actor.uid,p_message_id:messageId}))};}
 if(action==='listCuratorMessages'){
   return {data:await dataOf(db.rpc('curator_chat_page',{
     p_user:actor.uid,p_before:cursor(input.before),p_after:cursor(input.after),p_revision:cursor(input.revision)
   }))};
 }
 if(action==='sendCuratorMessage'){
   const photos=input.photos??[];
   if(!Array.isArray(photos)||photos.length>4||photos.some(p=>typeof p!=='string'||p.length>191148||p.length%4!==0||!/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(p)))invalid('Прикрепите не более четырёх фотографий JPEG.');
   let document=null;
   if(input.document!=null){
     const file=input.document as Input;
     if(typeof file!=='object'||!['application/pdf','text/plain'].includes(String(file.mime))||typeof file.data!=='string'||file.data.length>174764||file.data.length%4!==0||!(/^[A-Za-z0-9+/]+={0,2}$/).test(file.data))invalid('Допустим один документ PDF или TXT до 128 КиБ.');
     document={name:text(file.name,180,'Имя файла'),mime:file.mime,data:file.data};
   }
   return {data:await dataOf(db.rpc('send_curator_message_with_attachments',{
     p_user:actor.uid,p_body:text(input.body??'',4000,'Сообщение',true),p_client_id:id(input.clientId),
     p_reply:cursor(input.replyTo),p_photos:photos,p_document:document
   }))};
 }
 const messageId=cursor(input.messageId);
 if(!messageId||messageId==='0')invalid('Выберите сообщение.');
 if(action==='getCuratorMessage')return {data:await dataOf(db.rpc('get_curator_message',{p_user:actor.uid,p_id:messageId}))};
 if(action==='getCuratorChatContext')return {data:await dataOf(db.rpc('curator_chat_context',{p_user:actor.uid,p_id:messageId}))};
 if(action==='setCuratorChatReaction')return {data:await dataOf(db.rpc('set_curator_chat_reaction',{p_user:actor.uid,p_id:messageId,p_emoji:input.emoji==null?null:text(input.emoji,8,'Реакция')}))};
 const revision=cursor(input.revision);
 if(revision===null)invalid('Откройте сообщение заново.');
 const deleting=action==='deleteCuratorMessage';
 return {data:await dataOf(db.rpc('change_curator_message',{
   p_user:actor.uid,p_id:messageId,p_revision:revision,p_delete:deleting,
   p_body:deleting?null:text(input.body,4000,'Сообщение',true)
 }))};
}
