const hidden = () => new Response(null,{status:404,headers:{'Cache-Control':'private, no-store'}});
export function createChatPhotoHandler({pool,identify,document=false}) {
  const table=document?'curator_chat_documents':'curator_chat_photos';
  return async (request,id) => {
    if (!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405,headers:{Allow:'GET, HEAD'}});
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return hidden();
    const identity = await identify(request);
    if (!identity) return hidden();
    const {rows} = await pool.query(`select i.content${document?',i.name,i.mime':''} from public.${table} i
      join public.curator_messages m on m.id=i.message_id and m.deleted_at is null
      where i.id=$1::uuid and exists(
        select 1 from public.account_roles where user_id=$2 and role in ('admin','curator')
      )`,[id,identity.uid]);
    if (!rows.length) return hidden();
    const {content,name,mime}=rows[0];
    const headers={'Content-Type':document?mime:'image/jpeg','Content-Length':String(content.length),'Cache-Control':'private, no-store',
      'Content-Security-Policy':"default-src 'none'",'X-Content-Type-Options':'nosniff'};
    if(document)headers['Content-Disposition']="attachment; filename*=UTF-8''"+encodeURIComponent(name).replace(/['()*]/g,char=>'%'+char.charCodeAt(0).toString(16));
    return new Response(request.method==='HEAD'?null:content,{headers});
  };
}
