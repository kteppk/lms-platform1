const ScheduleExport=(()=>{
 const days=['Понедельник','Вторник','Среда','Четверг','Пятница','Суббота','Воскресенье'];
 function timeLabel(start,end){return start&&end?`${start.slice(0,5)}–${end.slice(0,5)}`:'';}
 const date=s=>new Date(s+'T12:00:00Z').toLocaleDateString('ru-RU',{timeZone:'UTC'});
 const dataHeaders=['Группа','День','№ пары','Состояние','Предмет','Преподаватель','Кабинет','Начало','Окончание','Примечание'];
 function workbook(data){
  const x=ResultsExport.xml,ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main',sheets=[],files={},taken=new Set(['данные','history']);
  const writeSheet=(name,rows,widths,header,merges=[],print=false)=>{
   const id=sheets.length+1,last=String.fromCharCode(64+widths.length),area='A1:'+last+rows.length;
   sheets.push({name,id,header,print});
   const body=rows.map((cells,i)=>{
    const row=i+1,style=row===header?2:row<header?1:0;
    const height=print?Math.max(24,Math.min(220,15*(1+Math.ceil(String(cells[2]||'').length/61)+(String(cells[2]||'').match(/\n/g)?.length??0)) )):24;
    return `<row r="${row}" ht="${height}" customHeight="1">${cells.map((v,c)=>{
     const ref=String.fromCharCode(65+c)+row;
     return typeof v==='number'?`<c r="${ref}" s="${style}"><v>${v}</v></c>`:`<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${x(v??'')}</t></is></c>`;
    }).join('')}</row>`;
   }).join('');
   files[`xl/worksheets/sheet${id}.xml`]=`<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${ns}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="${area}"/><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="${header}" topLeftCell="A${header+1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w,c)=>`<col min="${c+1}" max="${c+1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${body}</sheetData>${merges.length?`<mergeCells count="${merges.length}">${merges.map(ref=>`<mergeCell ref="${ref}"/>`).join('')}</mergeCells>`:''}${!print?`<autoFilter ref="${area}"/>`:''}<printOptions horizontalCentered="1"/><pageMargins left="0.25" right="0.25" top="0.35" bottom="0.35" header="0.1" footer="0.1"/><pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/></worksheet>`;
  };
  const dataRows=[dataHeaders];
  for(const {group:g,cells,dated=[]} of data.groups){
   let name=(g.name.replace(/[\\/*?:\[\]]/g,' ').trim().slice(0,31).replace(/^'+|'+$/g,'')||'Группа'),base=name,n=1;
   while(taken.has(name.toLocaleLowerCase('ru')))name=base.slice(0,26)+' '+(++n);
   taken.add(name.toLocaleLowerCase('ru'));
   const rows=[[`Расписание · группа ${g.name}${g.course?' · '+g.course+' курс':''}`],[g.program||''],
    [`Основное расписание повторяется еженедельно · выгрузка на неделю с ${date(data.week)}`],
    ['День','№ пары','Предмет · преподаватель · время','Кабинет']];
   const merges=['A1:D1','A2:D2','A3:D3'];
   const bySlot=new Map(cells.map(c=>[`${c.weekday}:${c.lesson_number}`,c]));
   const dayCount=cells.some(c=>c.weekday===7)?7:6;
   for(let day=1;day<=dayCount;day++){
    const first=rows.length+1;
    for(let slot=1;slot<=g.lessons_per_day;slot++){
     const c=bySlot.get(`${day}:${slot}`),lesson=c?.status==='lesson';
     const detail=lesson?[c.title,c.teacher_label,timeLabel(c.starts_at,c.ends_at),c.note].filter(Boolean).join('\n'):c?'Нет пары':'Не заполнено';
     rows.push([slot===1?days[day-1]:'',slot,detail,lesson?c.room:'']);
     if(c)dataRows.push([g.name,days[day-1],slot,lesson?'Занятие':'Нет пары',c.title,c.teacher_label,c.room,
      c.custom_starts_at?.slice(0,5),c.custom_ends_at?.slice(0,5),c.note]);
    }
    if(g.lessons_per_day>1)merges.push(`A${first}:A${rows.length}`);
   }
   if(dated.length){
    rows.push(['Дополнительные занятия на выбранной неделе']);
    merges.push(`A${rows.length}:D${rows.length}`);
    for(const d of dated)rows.push([date(d.lesson_date),'',[d.title,timeLabel(d.starts_at,d.ends_at),d.note].filter(Boolean).join('\n'),d.room]);
   }
   writeSheet(name,rows,[19,8,57,10],4,merges,true);
  }
  writeSheet('Данные',dataRows,[19,17,9,14,34,25,12,12,12,30],1);
  files['[Content_Types].xml']=`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats-package/2006/content-types"/>`.replace('http://schemas.openxmlformats-package/2006/content-types','http://schemas.openxmlformats.org/package/2006/content-types').replace('/>',`><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map(s=>`<Override PartName="/xl/worksheets/sheet${s.id}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
  files['_rels/.rels']='<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="book" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';
  files['xl/workbook.xml']=`<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${ns}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map(s=>`<sheet name="${x(s.name)}" sheetId="${s.id}" r:id="sheet${s.id}"/>`).join('')}</sheets><definedNames>${sheets.filter(s=>s.print).map((s,i)=>`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${x(s.name.replaceAll("'","''"))}'!$1:$${s.header}</definedName>`).join('')}</definedNames></workbook>`;
  files['xl/_rels/workbook.xml.rels']=`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map(s=>`<Relationship Id="sheet${s.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${s.id}.xml"/>`).join('')}<Relationship Id="styles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  files['xl/styles.xml']=`<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="${ns}"><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="12"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE6E4DA"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border/><border><left style="thin"><color rgb="FFB9B7AE"/></left><right style="thin"><color rgb="FFB9B7AE"/></right><top style="thin"><color rgb="FFB9B7AE"/></top><bottom style="thin"><color rgb="FFB9B7AE"/></bottom></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  return ResultsExport.pack(files);
 }
 function download(data){
  const url=URL.createObjectURL(workbook(data)),a=document.createElement('a');a.href=url;
  a.download=data.groups.length?`Расписание — ${data.groups.length===1?data.groups[0].group.name:'все группы'} — ${data.week}.xlsx`.replace(/[<>:"/\\|?*]/g,' '):'Шаблон импорта расписания.xlsx';
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
 }
 return {workbook,download,timeLabel,dataHeaders,days};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=ScheduleExport;
