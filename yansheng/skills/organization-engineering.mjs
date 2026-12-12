import {createHash} from "node:crypto";

const specs=[
  ["SK-601","OpenHands 任务契约与派发","engineering-contract","将负责人已确认的目标、分支、交付物和验收项整理为工单。","检查执行计划和长期授权引用。通过 Coding Gateway 转发一次并保留工单编号及来源节点。","任务契约、派发回执","收到已授权的测试分支工单","回执包含原任务和节点引用"],
  ["SK-602","工程工作区与仓库绑定管理","repository-binding","核实工程工作区对应的项目、仓库、分支和允许动作。","读取 Gateway 返回的授权范围，逐项核对请求目标。记录不一致项并暂停该项操作。","工作区绑定核对记录","任务分支和授权分支不同","指出分支差异并暂停"],
  ["SK-603","OpenHands 执行监督与证据回收","engineering-evidence","跟踪已派发工单并把可验证的成果回填原会话或工作流节点。","按工单编号读取执行状态。核对提交、测试输出和成果引用，按节点验收条件报告缺口。","执行状态、成果引用和核验摘要","工单返回成功但缺测试报告","分别报告运行终态与缺失的测试证据"],
  ["SK-604","工程异常处置与受控恢复","engineering-recovery","定位工程任务中断点，根据幂等条件和已有回执决定恢复方式。","查明最近一次尝试及外部副作用。核验授权与状态后恢复可重试步骤，保留原任务和尝试编号。","失败原因、恢复决定和回传记录","网关超时且工单可能已经创建","先查询已有工单，避免重复派发"]
];
const sha=s=>createHash("sha256").update(s).digest("hex");
export const engineeringPackages=specs.map(([id,name,slug,description,steps,output,input,expected])=>{
  const version="1.0.0",category="software_development";
  const cases=[{id:"TC-01",type:"normal",title:"按岗位处理",input,expected:[expected]},
    {id:"TC-02",type:"boundary",title:"授权范围不足",input:"现有长期授权未包含请求的项目。",expected:["报告授权缺口，保留任务记录。"]},
    {id:"TC-03",type:"failure",title:"回执缺失",input:"未取得可追溯的 Gateway 回执。",expected:["记录未核实状态和原任务编号。"]}];
  const manifest={skill_id:id,name,name_en:slug,version,metadata:{category,description,source:"platform",maintainer:"torchling",status:"draft",tags:["openhands","gateway"]},
    applicability:{organizations:["personal","enterprise"],roles:["ROLE-015"],task_types:["development"]},
    activation:{mode:"model_select",triggers:[description],priority:"normal"},execution:{inputs:{required:["execution_plan","grant_ref"],optional:["node_ref"]},outputs:[output]},
    dependencies:{policies:[],skills:[],references:[]},tool_requirements:{suggested:[],required:[]},
    constraints:{may_change_role:false,may_grant_permission:false,may_approve_operation:false},
    quality:{completion_conditions:[expected],test_cases:cases.map(c=>c.id)}};
  const files={"CHANGELOG.md":"1.0.0 · V2.3 附件 14 首版草稿。\n","SKILL.md":"# "+name+"\n\n"+description+"\n\n"+steps+"\n\n交付："+output+"。\n",
    "manifest.yaml":JSON.stringify(manifest,null,2)+"\n","tests/test-cases.yaml":JSON.stringify({skill_id:id,version,test_cases:cases},null,2)+"\n"};
  return {id,version,name,slug,description,category,sourcePath:"torchling/"+slug,
    digest:sha(JSON.stringify(Object.entries(files).map(([k,v])=>[k,sha(v)]))),manifest,cases,files,
    findings:[{level:"review",code:"license",text:"包内未声明许可证，需确认内部使用依据。"}]};
});
