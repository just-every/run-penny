export function imageType(bytes:Uint8Array):string|null {
 const starts=(values:number[])=>values.every((v,i)=>bytes[i]===v)
 if(starts([137,80,78,71,13,10,26,10]))return 'image/png'
 if(starts([255,216,255]))return 'image/jpeg'
 const text=new TextDecoder('ascii').decode(bytes.slice(0,12))
 if(text.startsWith('GIF87a')||text.startsWith('GIF89a'))return 'image/gif'
 if(text.startsWith('RIFF')&&text.slice(8)==='WEBP')return 'image/webp'
 return null
}
