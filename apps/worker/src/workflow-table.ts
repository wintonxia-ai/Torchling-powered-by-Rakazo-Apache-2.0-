import {workflowTableRules} from "@rakazo/contracts";
// Compare exact decimal values without binary floating-point rounding or implicit unit conversion.
function decimal(text:string){
  if(text.length>64 || !/^[+-]?\d+(?:\.\d+)?$/u.test(text))return;
  const [whole,part=""]=text.split(".");
  return {value:BigInt(whole!+part),scale:10n**BigInt(part.length)};
}
// Opt in with one standalone criteria line. Narrative criteria still need review.
const splitRow=(line:string)=>line.trim().replace(/^\||\|$/g,"").split("|").map(cell=>cell.trim().replace(/[*\x60]/g,"").trim());
export function checkWorkflowTable(criteria:string,output:string):string|null{
  const {columns:required,units,products,issue}=workflowTableRules(criteria);
  if(issue)return issue;
  if(!required.length)return null;
  const lines=output.split(/\r?\n/);
  const headerAt=lines.findIndex((l,i)=>l.includes("|")&&lines[i+1]?.includes("|")&&splitRow(lines[i+1]!).every(c=>/^:?-{3,}:?$/.test(c)));
  if(headerAt<0)return "缺少可核对的 Markdown 表格。";
  if(lines.slice(headerAt+2).some(l=>l.includes("|")&&splitRow(l).every(c=>/^:?-{3,}:?$/.test(c))))
    return "自动核对仅接受一张完整表格，请合并后提交。";
  const header=splitRow(lines[headerAt]!);
  if(header.length!==splitRow(lines[headerAt+1]!).length||new Set(header).size!==header.length)return "表格列数不一致或列名重复。";
  const missing=required.filter(c=>!header.includes(c));
  if(missing.length)return "交付表格缺少必填列："+missing.join("、");
  const indices=required.map(c=>header.indexOf(c));
  let rows=0;
  for(const l of lines.slice(headerAt+2)){
    if(!l.includes("|"))break;
    const cells=splitRow(l);
    rows++;
    if(cells.length!==header.length)return "交付表格第 "+rows+" 行列数不一致。";
    const empty=indices.filter(i=>!cells[i]||/^(?:[-—]+|null|undefined)$/i.test(cells[i]!));
    if(empty.length)return "交付表格第 "+rows+" 行缺少内容："+empty.map(i=>header[i]).join("、");
    const value=(name:string)=>cells[header.indexOf(name)]!;
    for(const [left,right] of units){
      const a=value(left),b=value(right);
      if(a!==b || /^(?:待确认|待核实|未知|未提供|不详|无|n\/?a|[？?]+)$/iu.test(a))
        return "交付表格第 "+rows+" 行的"+left+"与"+right+"不一致或未明确，请核实换算依据。";
    }
    for(const [total,qty,price] of products){
      const a=decimal(value(total)),b=decimal(value(qty)),c=decimal(value(price));
      if(!a||!b||!c)return "交付表格第 "+rows+" 行的"+[total,qty,price].join("、")+"必须是纯数字，请核实后重新提交。";
      if(a.value*b.scale*c.scale!==b.value*c.value*a.scale)
        return "交付表格第 "+rows+" 行的"+total+"与"+qty+"×"+price+"不符，请复核。";
    }
  }
  return rows?null:"交付表格没有数据行。";
}
