/** Only explicit page ranges, no silently ignored invalid or filed pages. */
export function parseIntakeRange(value:string,count:number,filed:ReadonlySet<number>):number[]{
  const pages=new Set<number>();
  if(!value.trim())return [];
  for(const token of value.split(',')){
    const match=token.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);if(!match)throw new Error('Enter page numbers or ranges, for example 1-3, 5.');
    const from=Number(match[1]),to=Number(match[2]??match[1]);
    if(from<1||to<from||to>count)throw new Error('A page range is outside this document.');
    for(let n=from;n<=to;n++){if(filed.has(n))throw new Error('A selected page is already filed. Review its history first.');pages.add(n);}
  }
  return [...pages].sort((a,b)=>a-b);
}
