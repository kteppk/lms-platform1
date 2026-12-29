const ScheduleImport = (() => {
  const maxFile = 5 * 1024 * 1024, maxXml = 4 * 1024 * 1024;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const tags = (root, name) => Array.from(root.getElementsByTagNameNS('*', name));

  function archive(bytes) {
    const view = new DataView(bytes);
    const u16 = i => view.getUint16(i, true), u32 = i => view.getUint32(i, true);
    let end = bytes.byteLength - 22;
    for (; end >= Math.max(0, bytes.byteLength - 65557); end--) {
      if (u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.byteLength) break;
    }
    if (end < Math.max(0, bytes.byteLength - 65557) || u16(end + 4) || u16(end + 6)) throw Error('Не удалось открыть книгу Excel.');
    const count = u16(end + 10), start = u32(end + 16), files = new Map();
    if (count > 2048 || start + u32(end + 12) > end) throw Error('Слишком большая или повреждённая книга.');
    for (let i = 0, pos = start; i < count; i++) {
      if (pos + 46 > end || u32(pos) !== 0x02014b50) throw Error('Повреждён каталог книги.');
      const nameLength = u16(pos + 28);
      const name = decoder.decode(new Uint8Array(bytes, pos + 46, nameLength));
      if (files.has(name)) throw Error('Файл Excel содержит повторяющиеся части.');
      files.set(name, { offset: u32(pos + 42), size: u32(pos + 20), length: u32(pos + 24), method: u16(pos + 10), encrypted: u16(pos + 8) & 1 });
      pos += 46 + nameLength + u16(pos + 30) + u16(pos + 32);
    }
    return async (name, required = true) => {
      const file = files.get(name);
      if (!file && !required) return null;
      if (!file || file.offset + 30 > start || file.encrypted || file.length > maxXml || u32(file.offset) !== 0x04034b50) {
        throw Error('Часть книги отсутствует, защищена или слишком велика.');
      }
      const first = file.offset + 30 + u16(file.offset + 26) + u16(file.offset + 28);
      if (first + file.size > start) throw Error('Повреждена часть книги.');
      const compressed = new Uint8Array(bytes, first, file.size);
      let xmlBytes;
      if (file.method === 0) xmlBytes = compressed;
      else if (file.method === 8) {
        let inflate;
        try { inflate = new DecompressionStream('deflate-raw'); }
        catch { throw Error('Для чтения этой книги откройте сайт в актуальной версии браузера.'); }
        const reader = new Blob([compressed]).stream().pipeThrough(inflate).getReader();
        xmlBytes = new Uint8Array(file.length);
        let offset = 0;
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            if (offset + value.length > file.length) throw Error('Часть книги превышает допустимый размер.');
            xmlBytes.set(value, offset);
            offset += value.length;
          }
          if (offset !== file.length) throw Error('Повреждена часть книги.');
        } finally { await reader.cancel().catch(() => {}); }
      } else throw Error('Книга использует неподдерживаемое сжатие.');
      if (xmlBytes.length !== file.length) throw Error('Повреждена часть книги.');
      const xml = decoder.decode(xmlBytes);
      if (/<!DOCTYPE/i.test(xml)) throw Error('Книга содержит неподдерживаемую разметку.');
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      if (tags(doc, 'parsererror').length) throw Error('Повреждена разметка книги.');
      return doc;
    };
  }

  function time(value) {
    if (!value) return '';
    if (/^\d{1,2}:\d\d(?::00)?$/.test(value)) return value.split(':').slice(0,2).map(part=>part.padStart(2,'0')).join(':');
    if (/^(?:0|0?\.\d+)(?:[eE][+-]?\d+)?$/.test(value) && Number(value) < 1) {
      const minutes = Math.round(Number(value) * 1440);
      if (minutes < 1440) return String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');
    }
    return value;
  }

  async function openBook(file) {
    if (!file || !/\.xlsx$/i.test(file.name) || file.size > maxFile || file.size < 22) throw Error('Выберите файл .xlsx размером до 5 МБ.');
    const open = archive(await file.arrayBuffer());
    const [book, relations, strings] = await Promise.all([
      open('xl/workbook.xml'),open('xl/_rels/workbook.xml.rels'),open('xl/sharedStrings.xml',false),
    ]);
    const text = node=>tags(node,'t').map(item=>item.textContent).join('');
    const shared = strings?tags(strings,'si').map(text):[];
    const sheets=tags(book,'sheet').flatMap(sheet=>{
      if(['hidden','veryHidden'].includes(sheet.getAttribute('state')))return [];
      const relationId=[...sheet.attributes].find(attr=>attr.localName==='id')?.value;
      const relation=tags(relations,'Relationship').find(node=>node.getAttribute('Id')===relationId);
      const target=new URL(relation?.getAttribute('Target')||'', 'https://workbook.invalid/xl/workbook.xml');
      if(relation?.getAttribute('TargetMode')==='External'||target.origin!=='https://workbook.invalid'||!/^\/xl\/worksheets\/[\w.-]+\.xml$/.test(target.pathname))return [];
      return [{name:sheet.getAttribute('name'),path:target.pathname.slice(1)}];
    });
    if(!sheets.length)throw Error('В книге нет видимых листов с таблицами.');
    return {
      sheets:sheets.map(sheet=>sheet.name),
      async read(name){
        const sheet=sheets.find(item=>item.name===name);
        if(!sheet)throw Error('Выберите лист Excel.');
        const doc=await open(sheet.path);
        const values=new Map();
        for(const row of tags(doc,'row')){
          const line=Number(row.getAttribute('r'));
          if(!Number.isInteger(line)||line<1||line>10001)throw Error('На листе слишком много строк.');
          const cells=new Map();
          for(const node of tags(row,'c')){
            const ref=node.getAttribute('r');
            const column=ref?.match(/^([A-Z]{1,3})\d+$/)?.[1];
            if(!column)continue;
            const index=[...column].reduce((result,char)=>result*26+char.charCodeAt(0)-64,0);
            const type=node.getAttribute('t'), value=tags(node,'v')[0]?.textContent??'';
            const label=(type==='inlineStr'?text(node):type==='s'?shared[Number(value)]??'':value).trim();
            const formula=tags(node,'f').length>0;
            if(label||formula||type==='e')cells.set(index,{label,ref,formula,invalid:type==='e'||(formula&&!label)});
          }
          if(cells.size)values.set(line,cells);
        }
        const headingMerges=tags(doc,'mergeCell').flatMap(node=>{
          const ref=node.getAttribute('ref')?.match(/^([A-Z]{1,3})1:([A-Z]{1,3})1$/);
          if(!ref)return [];
          return [[...ref[1]].reduce((result,char)=>result*26+char.charCodeAt(0)-64,0)];
        });
        return name==='Данные'?{rows:readData(values),groups:[],warnings:[]}:readBoard(values,headingMerges);
      },
    };
  }

  function readData(values){
    const rows = [];
    let foundHeader = false;
    for (const [line,cells] of values) {
      const values=ScheduleExport.dataHeaders.map((_,i)=>{
        const cell=cells.get(i+1);
        if(cell?.formula||cell?.invalid)throw Error(`Строка ${line}. Замените формулы и ошибки Excel обычными значениями.`);
        return cell?.label??'';
      });
      if (line===1) {
        foundHeader=values.every((value,index)=>value===ScheduleExport.dataHeaders[index]);
        if (!foundHeader) throw Error('Заголовки листа «Данные» изменены. Используйте шаблон.');
        continue;
      }
      const [group,weekday,slot,status,title,teacherLabel,room,starts,ends,note]=values;
      if ((!status||status==='Не заполнено') && !values.slice(4).some(Boolean)) continue;
      if (!['Занятие','Нет пары'].includes(status)) throw Error(`Строка ${line}. Укажите «Занятие» или «Нет пары».`);
      const day=ScheduleExport.days.findIndex(name=>name.toLowerCase()===weekday.toLowerCase())+1||Number(weekday);
      rows.push({line,group:group.replace(/\s+/g,' '),day,number:Number(slot),status:status==='Занятие'?'lesson':'free',
        title,teacherLabel,room,startsAt:time(starts),endsAt:time(ends),note});
    }
    if (!foundHeader||!rows.length) throw Error('На листе «Данные» нет занятий для импорта.');
    return checkedSize(rows);
  }

  function checkedSize(rows){
    if (rows.length>1000) throw Error('За один раз можно загрузить до 1000 заполненных строк.');
    if (new Blob([JSON.stringify(rows)]).size>900000) throw Error('Данных слишком много. Разделите книгу на несколько файлов.');
    return rows;
  }

  function readBoard(values,headingMerges){
    const clean=value=>value.replace(/\s+/g,' ').trim();
    const cell=(r,c)=>values.get(r)?.get(c);
    const label=(r,c)=>cell(r,c)?.label??'';
    const names=ScheduleExport.days.map(day=>day.toLowerCase());
    const days=[...values].flatMap(([line,cells])=>{
      const day=names.indexOf(clean(cells.get(1)?.label??'').toLowerCase());
      return line>2&&day>=0?[{line,day:day+1}]:[];
    });
    if(!days.length||days.some((item,index)=>index&&(item.day<=days[index-1].day||item.line<days[index-1].line+12))){
      throw Error('На этом листе не найдены последовательные блоки дней расписания.');
    }
    const headers=[...(values.get(2)??[])];
    const programs=[...(values.get(1)??[])].filter(([,v])=>/^(?:\d{2}\.\d{2}\.\d{2}\s|Расписание занятий на базе)/i.test(v.label))
      .map(([index,v])=>[index,v.label]);
    for(const index of headingMerges)if(!label(1,index))programs.push([index,'']);
    programs.sort((a,b)=>a[0]-b[0]);
    const entries=new Map(),warnings=[];
    for(const [column,header] of headers){
      const name=clean(header.label),secondary=name.match(/^[НH]\s*9\s*[-–—]\s*(\d{2})(?:\s|$)/iu);
      const vocational=name.match(/^([1-4])\s*курс\s*(?:группа\s*)?(\d{4})$/iu);
      if(!secondary&&!vocational)continue;
      const group=secondary?'Н 9-'+secondary[1]:vocational[2];
      const match=offset=>days.reduce((score,day)=>score+Array.from({length:6},(_,i)=>Number(label(day.line+i*2,offset))===i+1).filter(Boolean).length,0);
      let pair=match(column)>=match(column-1)?column:column-1, numbering=pair;
      if(match(pair)<days.length*3){
        const subjectCount=days.reduce((total,day)=>total+Array.from({length:6},(_,i)=>label(day.line+i*2,column))
          .filter(value=>/\p{L}{3}/u.test(value)).length,0);
        const shared=[column-2,column-3,column-4].find(offset=>match(offset)>=days.length*3);
        if(!shared||!subjectCount){
          warnings.push(`${group} (${header.ref}). Не читается нумерация пар.`);continue;
        }
        pair=column-1;numbering=shared;
      }
      const program=secondary?name.slice(secondary[0].length).trim():(programs.filter(([index])=>index<=pair+1).at(-1)?.[1]??'');
      const rows=[];
      for(const day of days){
        for(let i=0;i<6;i++){
          const line=day.line+i*2, number=i+1;
          const subject=cell(line,pair+1),teacher=cell(line+1,pair+1),room=cell(line,pair+2);
          const title=clean(subject?.label??''),teacherLabel=clean(teacher?.label??'');
          const cabinet=clean(room?.label??''),printed=label(line,numbering);
          if(!title&&!teacherLabel&&!cabinet&&![subject,teacher,room].some(value=>value?.invalid))continue;
          if([subject,teacher,room].some(value=>value?.invalid)||!title||(printed&&Number(printed)!==number)){
            warnings.push(`${group}, ${ScheduleExport.days[day.day-1]}, пара № ${number}. Проверьте ячейки рядом со строкой ${line}.`);
            continue;
          }
          const free=/^нет\s+пары$/iu.test(title);
          rows.push({line,group,day:day.day,number,status:free?'free':'lesson',title:free?'':title,
            teacherLabel:free?'':teacherLabel,room:free?'':cabinet,startsAt:'',endsAt:'',note:''});
        }
      }
      const last=days.at(-1).line+11;
      const extra=[...values].filter(([line,cells])=>line>last&&cells.get(pair+1)?.label).map(([,cells])=>cells.get(pair+1).ref);
      if(extra.length)warnings.push(`${group}. Записи вне блоков дней пропущены (${extra.slice(0,5).join(', ')}).`);
      const blocks=entries.get(group)??[];
      blocks.push({group,course:vocational?.[1]??'',program:clean(program),lessonsPerDay:6,rows,ref:header.ref});
      entries.set(group,blocks);
    }
    const groups=[];
    for(const [name,blocks] of entries){
      const first=blocks[0],content=block=>JSON.stringify([block.course,block.program,block.rows]);
      if(blocks.some(block=>content(block)!==content(first))){
        warnings.push(`${name}. В книге разные версии одной группы (${blocks.map(block=>block.ref).join(', ')}). Выберите лист без конфликта или поправьте заголовки.`);
        continue;
      }
      if(first.rows.length)groups.push(first);
    }
    if(!groups.length)throw Error('На выбранном листе нет занятий, которые можно импортировать.'+(warnings.length?' '+warnings[0]:''));
    return {rows:checkedSize(groups.flatMap(group=>group.rows)),groups:groups.map(({rows,ref,...group})=>group),warnings};
  }

  async function read(file,name){
    const book=await openBook(file);
    return (await book.read(name??(book.sheets.includes('Данные')?'Данные':book.sheets[0]))).rows;
  }
  return {read,openBook};
})();
