const SubjectRequests=(()=>{
 const e=escapeHtml,labels={pending:'На рассмотрении',approved:'Одобрена',rejected:'Отклонена'};
 async function render(root,onPending){
  root.innerHTML='<h2>Заявки на предметы</h2><p role="status">Загрузка заявок…</p>';
  try{
   const rows=await callFunction('listSubjectJoinRequests',{},undefined,{fresh:true});
   if(!root.isConnected)return;
   const incoming=rows.filter(row=>row.direction==='incoming'),outgoing=rows.filter(row=>row.direction==='outgoing');
   onPending?.(incoming.filter(row=>row.status==='pending'&&!row.archived).length);
   root.innerHTML=`<h2>Заявки на предметы</h2><h3>Входящие</h3><div class="subject-requests">${incoming.map(row=>`
    <article class="subject-request"><div><strong>${e(row.subject_title)}</strong><p>${e(row.teacher_name)}</p>${row.archived?'<p class="meta">Предмет в архиве</p>':''}</div>
     <div class="actions"><button type="button" class="primary" data-request="${e(row.id)}" data-approve="true" ${row.archived?'disabled':''}>Одобрить</button>
     <button type="button" class="secondary" data-request="${e(row.id)}" data-approve="false">Отклонить</button></div></article>`).join('')||'<p class="empty-state">Новых заявок нет.</p>'}</div>
    ${outgoing.length?`<details><summary>Мои заявки (${outgoing.length})</summary><ul>${outgoing.map(row=>`<li>${e(row.subject_title)} · ${e(row.archived?'Предмет удалён':labels[row.status])}</li>`).join('')}</ul></details>`:''}
    <p data-request-status role="status"></p>`;
   root.onclick=async event=>{
    const button=event.target.closest('[data-request]');if(!button||button.disabled)return;
    const buttons=button.closest('article').querySelectorAll('button:not(:disabled)');buttons.forEach(node=>node.disabled=true);
    const approve=button.dataset.approve==='true';
    try{
     await callFunction('reviewSubjectJoinRequest',{requestId:button.dataset.request,approve});
     Portal.toast(approve?'Заявка одобрена':'Заявка отклонена','','success');
     if(root.isConnected)await render(root,onPending);
    }catch(error){
     if(!root.isConnected)return;
     root.querySelector('[data-request-status]').textContent=error.message;
     buttons.forEach(node=>node.disabled=false);
    }
   };
  }catch(error){
   if(root.isConnected)onPending?.(0);
   if(root.isConnected)root.innerHTML=`<h2>Заявки на предметы</h2><p role="alert">${e(error.message)}</p>`;
  }
 }
 return {render};
})();
