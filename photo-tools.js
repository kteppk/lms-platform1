const PhotoTools = (() => {
  const maxPhotoBytes=140*1024;
  async function preparePhoto(file){
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>20*1024*1024||!file.size)throw Error('Выберите фото JPEG, PNG или WebP размером до 20 МБ.');
    let image;
    try{image=await createImageBitmap(file);}catch{throw Error('Не удалось открыть фото «'+file.name+'».');}
    try{
      const canvas=document.createElement('canvas'),context=canvas.getContext('2d');
      for(const size of [1600,1200,900,650]){
        const scale=Math.min(1,size/Math.max(image.width,image.height));
        canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
        context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);
        for(const quality of [.85,.72,.58]){
          const imageUrl=canvas.toDataURL('image/jpeg',quality),data=imageUrl.split(',')[1];
          if(data&&Math.ceil(data.length*3/4)<=maxPhotoBytes)return {data,url:imageUrl};
        }
      }
      throw Error('Не удалось уменьшить размер фото «'+file.name+'».');
    }finally{image.close();}
  }
  return {prepare:preparePhoto};
})();
