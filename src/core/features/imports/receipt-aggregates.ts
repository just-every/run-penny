import type {SourceRecord} from '../../../../base/modules/import-kit/src/types'
import {asObject} from './mapping-support'

export interface AggregateCell {field:string;category:string;value:number|string}
export interface AggregateTotal {field:string;category:string;total:number|string|null;rows:number}

export function sourceCells(record:SourceRecord):AggregateCell[] {
 const payload=asObject(record.payload)
 if(payload._format==='classic-csv')return ['Score (Total Votes)','Comment Count','Company Count','Associated MRR']
  .filter(field=>field in payload&&payload[field]!=='')
  .map(field=>({field,category:field==='Associated MRR'?'revenue':'count',value:String(payload[field])}))
 if(payload._format==='ideas-csv'||payload._format==='uservoice-ideas-csv'){
  const meta=asObject(payload._format==='ideas-csv'?payload._idea:payload._uservoice)
  const cells=meta.aggregates as unknown as AggregateCell[]
  // The native Ideas mapper also retains the original decimal spelling.
  return cells.map(cell=>payload._format==='ideas-csv'&&cell.category==='revenue'&&typeof payload[cell.field]==='string'&&/^\d+(?:\.\d+)?$/.test(payload[cell.field] as string)
   ?{...cell,value:payload[cell.field] as string}:cell)
 }
 return []
}

// Canny supplies nonnegative decimal cells without a currency code. Sum the
// supplied units at their original scale. Use a JSON string only when a JSON
// number would change the result or omit significant digits.
function addDecimal(left:number|string,right:number|string):number|string {
 const [wholeA,fractionA='']=String(left).split('.'),[wholeB,fractionB='']=String(right).split('.')
 const scale=Math.max(fractionA.length,fractionB.length)
 const digits=(BigInt(wholeA+fractionA.padEnd(scale,'0'))+BigInt(wholeB+fractionB.padEnd(scale,'0'))).toString().padStart(scale+1,'0')
 const fraction=scale?digits.slice(-scale).replace(/0+$/,''):''
 const exact=(scale?digits.slice(0,-scale):digits)+(fraction?'.'+fraction:'')
 const numeric=Number(exact)
 return String(numeric)===exact?numeric:exact
}

export function addCells(totals:Map<string,AggregateTotal>,cells:AggregateCell[],decimal:boolean):void {
 for(const cell of cells){
  const key=JSON.stringify([cell.field,cell.category])
  const total=totals.get(key)??{field:cell.field,category:cell.category,total:cell.category==='company'?null:0,rows:0}
  total.rows++
  if(total.total!==null)total.total=decimal?addDecimal(total.total,cell.value):Number(total.total)+Number(cell.value)
  totals.set(key,total)
 }
}
