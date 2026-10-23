/** A bounded ZIP archive of separate originals, not a rewritten/flattened PDF. */
export function storedZip(files: Array<{name:string;bytes:Buffer}>) {
  if(!files.length||files.length>22||new Set(files.map(f=>f.name)).size!==files.length)throw new Error('Invalid archive entries');
  const archiveSize=files.reduce((size,file)=>size+file.bytes.length+76+2*Buffer.byteLength(file.name),22);
  if(archiveSize>40*1024*1024)throw new Error('Archive exceeds 40 MB');
  const local:Buffer[]=[],directory:Buffer[]=[];let offset=0;
  for(const file of files){
    if(!/^[a-zA-Z0-9_.-]{1,100}$/.test(file.name)||file.name==='.'||file.name==='..')throw new Error('Unsafe archive name');
    if(offset+file.bytes.length>40*1024*1024)throw new Error('Archive exceeds 40 MB');
    let crc=0xffffffff;for(const byte of file.bytes){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}crc=(crc^0xffffffff)>>>0;
    const name=Buffer.from(file.name),header=Buffer.alloc(30);header.writeUInt32LE(0x04034b50);header.writeUInt16LE(20,4);header.writeUInt16LE(33,12);header.writeUInt32LE(crc,14);header.writeUInt32LE(file.bytes.length,18);header.writeUInt32LE(file.bytes.length,22);header.writeUInt16LE(name.length,26);
    const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(33,14);central.writeUInt32LE(crc,16);central.writeUInt32LE(file.bytes.length,20);central.writeUInt32LE(file.bytes.length,24);central.writeUInt16LE(name.length,28);central.writeUInt32LE(offset,42);
    local.push(header,name,file.bytes);directory.push(central,name);offset+=header.length+name.length+file.bytes.length;
  }
  const index=Buffer.concat(directory),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);end.writeUInt32LE(index.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...local,index,end]);
}
