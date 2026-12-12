import {workflowTableRules} from "@rakazo/contracts";
import {it,expect} from "vitest";
import {checkWorkflowTable as check} from "./workflow-table.js";


const math="单位一致：采购单位=报价单位\n乘积核对：金额=数量×单价";
const invoice=(row:string)=>"|采购单位|报价单位|数量|单价|金额|\n|---|---|---|---|---|\n"+row;
it("checks units without guessing a conversion and ignores narrative-only criteria",()=>{
  const mismatched=invoice("|套|台|2|100|200|");
  expect(check(math,mismatched)).toContain("不一致");
  expect(check("按原文转录",mismatched)).toBeNull();
  expect(check(math,invoice("|待确认|待确认|2|100|200|"))).toContain("未明确");
});
it("requires numeric values and checks each row using decimal arithmetic",()=>{
  expect(check(math,invoice("|件|件|0.1|0.2|0.02|\n|套|套|0|20|0|"))).toBeNull();
  expect(check(math,invoice("|件|件|3|0.1|0.30|\n|台|台|3|10|31|"))).toContain("第 2 行");
  expect(check(math,invoice("|台|台|2|100|待确认|"))).toContain("纯数字");
  expect(check(math,invoice("|台|台|2|100|200元|"))).toContain("纯数字");
  expect(check(math,invoice("|台|台|2|100|199.99999999999999999|"))).toContain("不符");
});
it("rejects malformed declarations before launch and refuses partial tables",()=>{
  for(const line of ["单位一致：单位=单位","乘积核对：单价×数量=金额","必填列：品名、、单位","乘积核对：金额=数量×"])
    expect(workflowTableRules(line).issue).toBeTruthy();
  expect(check(math,head+"|阀|件|0|原表|")).toContain("缺少必填列");
  expect(check(math,invoice("|件|件|1|1|1|")+"\n\n"+invoice("|件|件|3|1|2|"))).toContain("一张");
});

const criteria="保留来源\n必填列：品名、数量、单位、来源";
const head="|品名|单位|数量|来源|\n|---|---|---|---|\n";
it("checks rows without treating zero as missing",()=>{
  expect(check(criteria,head+"|阀|件|0|原表|")).toBeNull();
  expect(check(criteria,head+"|阀|件|待确认|原表|")).toBeNull();
  expect(check("只转录，不换算","2 套")).toBeNull();
});
it("blocks missing columns, empty data, shifted cells and a bare success claim",()=>{
  for(const output of ["已完成",head,head+"|阀||2|原表|",head+"|阀|2|原表|",head+"|阀|件|2|null|",head.replace("单位","数量")+"|阀|件|2|表|"])
    expect(check(criteria,output)).toBeTruthy();
  expect(check(criteria,head.replace("单位","分类")+"|阀|件|2|原表|")).toContain("单位");
});
