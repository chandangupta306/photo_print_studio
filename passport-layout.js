export function layoutPassportRows(customers,{pageWidth,photoWidth,photoHeight,gap,top}){
  const rows=[];
  let y=top;
  for(const customer of customers){
    const copies=customer.copies;
    const scale=Math.min(1,(pageWidth-(copies-1)*gap)/(copies*photoWidth));
    const width=Math.floor(photoWidth*scale),height=Math.round(photoHeight*width/photoWidth);
    const rowWidth=copies*width+(copies-1)*gap;
    rows.push({customer,copies,x:Math.round((pageWidth-rowWidth)/2),y,width,height});
    y+=height+gap;
  }
  return rows;
}
