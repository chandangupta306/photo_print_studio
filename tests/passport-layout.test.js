import {describe,it,expect} from 'vitest';
import {layoutPassportRows} from '../passport-layout.js';

const page={pageWidth:4960,photoWidth:756,photoHeight:971,gap:24,top:71};

describe('passport A4 customer rows',()=>{
  it('centers each customer row and stacks the next row below the prior one',()=>{
    const first={copies:6},second={copies:4};
    const rows=layoutPassportRows([first,second],page);

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({customer:first,copies:6,y:71,width:756,height:971});
    expect(rows[1]).toMatchObject({customer:second,copies:4,y:1066,width:756,height:971});
    expect(rows[0].x).toBe(Math.round((4960-(6*756+5*24))/2));
    expect(rows[1].x).toBe(Math.round((4960-(4*756+3*24))/2));
  });

  it('moves every customer row together when the top margin changes',()=>{
    const people=[{copies:6},{copies:6},{copies:6}];
    const original=layoutPassportRows(people,page);
    const shifted=layoutPassportRows(people,{...page,top:95});

    expect(shifted.map((row,index)=>row.y-original[index].y)).toEqual([24,24,24]);
  });

  it('fits twelve copies across the page and keeps one copy at its base size',()=>{
    const twelve=layoutPassportRows([{copies:12}],page)[0];
    const one=layoutPassportRows([{copies:1}],page)[0];

    expect(12*twelve.width+11*page.gap).toBeLessThanOrEqual(page.pageWidth);
    expect(one.width).toBe(page.photoWidth);
    expect(one.height).toBe(page.photoHeight);
  });
});
