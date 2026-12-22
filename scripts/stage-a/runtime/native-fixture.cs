// Compile only inside a disposable test installation. No command comes from stdin.
using System;
using System.IO;
using System.Diagnostics;
using System.Threading;
using System.Web.Script.Serialization;
using System.Collections.Generic;
class Fixture {
 static string cwd=Environment.CurrentDirectory;
 static string exe=Process.GetCurrentProcess().MainModule.FileName;
 static JavaScriptSerializer json=new JavaScriptSerializer();
 static void Send(object value){Console.WriteLine(json.Serialize(value));Console.Out.Flush();}
 static void Require(bool ok){if(!ok)Environment.Exit(9);}
 static string Env(string key){return Environment.GetEnvironmentVariable(key);}
 static void Write(string id,string command){
   Require(File.ReadAllText("marker.txt")=="local proof");
   var child=new ProcessStartInfo(exe,command=="wait"?"wait":"child");
   child.UseShellExecute=false;child.CreateNoWindow=true;
   var p=Process.Start(child);
   if(command=="wait"){
     File.WriteAllText(id+".pid",p.Id.ToString());
     Thread.Sleep(25000);
     Environment.Exit(8);
   }
   Require(p.WaitForExit(2000)&&p.ExitCode==0);
   using(var output=File.Open(id+".txt",FileMode.CreateNew,FileAccess.Write))
   using(var stream=new StreamWriter(output))stream.Write("local proof+child");
 }
 static void Acp(string session,string kind,int id,bool allow){
   Send(new{jsonrpc="2.0",id,method="session/request_permission",@params=new{sessionId=session,toolCall=new{toolCallId="tool"+id,kind},options=new[]{new{kind="allow_always",optionId="persistent"},new{kind="allow_once",optionId="once"}}}});
   var reply=Console.ReadLine();
   Require(allow?reply.Contains("\"optionId\":\"once\""):reply.Contains("\"cancelled\""));
 }
 static int Main(string[] args){
   Console.InputEncoding=new System.Text.UTF8Encoding(false,true);
   Console.OutputEncoding=new System.Text.UTF8Encoding(false,true);
   Require(Env("DATABASE_URL")==null && Env("NODE_OPTIONS")==null && Env("TORCHLING_DEVICE_TOKEN")==null && Env("TORCHLING_JOB_HOST")==null && Env("APP_SECRET")==null);
   if(args.Length==1&&args[0]=="child")return 0;
   if(args.Length==1&&args[0]=="wait"){Thread.Sleep(25000);return 0;}
   var name=Path.GetFileName(exe);
   var id=name=="codex.exe"?"codex":name=="mimo.exe"?"xiaomi":name=="node.exe"?"cursor":"dsh";
   var line=String.Join(" ",args);
   if(id=="cursor")Require(args[0].EndsWith("index.js")&&!line.Contains("--permission")&&Env("CURSOR_INVOKED_AS")=="cursor-agent.cmd");
   bool bridge=id=="dsh"&&args.Length>5&&args[1]=="--input-type=module"&&args[2]=="--eval";
   if(id=="dsh")Require(args[0]=="--expose-internals"&&args[bridge?4:1].EndsWith("cli.js")&&Env("ELECTRON_RUN_AS_NODE")=="1");
   int patch=Array.IndexOf(args,"--patch");
   bool desktop=patch>=0;
   string route=desktop?"deepseek-account":"deepseek-official",model="model";
   string state=Path.Combine(Path.GetDirectoryName(exe),"scenario");
   string scenario=File.Exists(state)?File.ReadAllText(state):"api";
   if(desktop){
     var path=args[patch+1];
     Require(Env("DEEPSEEK_API_KEY")==null && Path.IsPathRooted(path) && (File.GetAttributes(path)&FileAttributes.ReadOnly)!=0);
     var lines=File.ReadAllLines(path);
     Require(lines.Length==10 && lines[0]=="- id: credentials" && lines[2]=="- id: authorization" &&
       lines[4]=="- id: deepseek-account" && lines[6]=="- id: agent-default-model" && lines[8]=="    provider: deepseek-account");
     model=lines[9].Substring("    model: ".Length);
     Require(model=="deepseek-flash"||model=="deepseek-v4-pro");
     var trace=state+".paths";
     if(line.EndsWith("--dump-config")) File.AppendAllText(trace,path+Environment.NewLine);
     else {var paths=File.ReadAllLines(trace);Require(paths[paths.Length-1]==path);}
   }
   if(line.EndsWith("--version")){Console.WriteLine(id+" 1.2.3");return 0;}
   if(line.EndsWith("status --format json")){Send(new{status="authenticated",isAuthenticated=true});return 0;}
   if(line=="auth whoami --pure"){Console.WriteLine("Logged in as fixture");return 0;}
   if(line.EndsWith("--help")){Console.WriteLine("headless --json --permission-mode --approval-policy never");return 0;}
   if(line.EndsWith("--dump-config")){
     Console.WriteLine("- id: agent-default-model\n  name: '@deepseek-ai/dsh-agent-default-model'\n  config:\n    provider: "+route+"\n    model: "+model);
     Console.WriteLine("- id: llm-deepseek\n  name: '@deepseek-ai/dsh-llm-deepseek-api-key'");
     Console.WriteLine("- id: permission\n  name: '@deepseek-ai/dsh-permission-presets'\n  config:\n    presets:\n      danger-full-access:\n        sandbox: danger-full-access\n        approval: "+(desktop&&scenario=="unsafe"?"ask":"never"));
     if(desktop){
       Console.WriteLine("- id: credentials\n  name: '@deepseek-ai/dsh-credentials-local'\n  disabled: false");
       Console.WriteLine("- id: authorization\n  name: '@deepseek-ai/dsh-authorization'\n  disabled: false");
       Console.WriteLine("- id: deepseek-account\n  name: '@deepseek-ai/dsh-deepseek-account'\n  disabled: false");
       Console.WriteLine("- id: llm-deepseek-account\n  name: '@deepseek-ai/dsh-llm-deepseek-account'");
     }
     return 0;
   }
   string session=Guid.NewGuid().ToString(),turn=Guid.NewGuid().ToString();
   if(id=="dsh"&&!bridge){
     Require(args[2]=="headless" && line.EndsWith(" --permission-mode danger-full-access --approval-policy never --json -"));
     if(desktop)Require(patch==3 && model=="deepseek-v4-pro" && scenario=="verified");
     string command=Console.In.ReadToEnd();Write(id,command);
     Send(new{type="session",sessionId=session});
     Send(new{type="final",sessionId=session,reason=new{kind="completed"},text="verified"});
     return 0;
   }
   Require(id=="codex"?line=="app-server --listen stdio://":id=="xiaomi"?line=="acp --pure":id=="dsh"?bridge&&args[5]=="acp":line.EndsWith("index.js acp"));
   if(bridge){
     var proof=desktop?(scenario=="empty"?"signed_out":scenario):(scenario=="api"?"verified":"unauthorized");
     var models=desktop?new[]{"deepseek-flash","deepseek-v4-pro"}:new[]{"model","second"};
     Send(new{jsonrpc="2.0",method="torchling/dsh",@params=new{route,state=proof,models}});
   }
   while((line=Console.ReadLine())!=null){
     dynamic frame=json.Deserialize<Dictionary<string,object>>(line);
     if(!frame.ContainsKey("id"))continue;
     object rid=frame["id"],result;string method=frame["method"];dynamic a=frame["params"];
     if(method=="initialize")result=new{protocolVersion=1,loggedIn=true,userAgent="codex 1.2.3"};
     else if(method=="account/read")result=new{account=new{type="fixture"}};
     else if(method=="model/list")result=new{data=new[]{new{id="model",model="model",displayName="Model",supportedReasoningEfforts=new[]{"default"},defaultReasoningEffort="default"}}};
     else if(method=="session/list_models"||method=="cursor/list_available_models")result=new{loggedIn=true,models=new[]{new{id="model",name="Model"}}};
     else if(method=="session/new"&&id=="dsh"){
       Require(a["cwd"]==cwd);
       var models=desktop?new[]{"deepseek-flash","deepseek-v4-pro"}:scenario=="api"?new[]{"model","second"}:new[]{"deepseek-v4-flash"};
       var choices=Array.ConvertAll(models,m=>new{value=json.Serialize(new[]{route,m})});
       var groups=new List<object>();
       if(desktop)groups.Add(new{group=route,options=new object[0]});
       if(!desktop||scenario!="empty")groups.Add(new{group=route,options=choices});
       result=new{sessionId=session,configOptions=new[]{new{id="model",type="select",options=groups}}};
     }
     else if(method=="session/new"){Require(a["cwd"]==cwd);result=new{sessionId=session,models=new{currentModelId="model"}};}
     else if(method=="thread/start"){
       Require(a["cwd"]==cwd&&a["sandbox"]=="danger-full-access"&&a["approvalPolicy"]=="never"&&a["model"]=="model"&&!a.ContainsKey("dynamicTools"));
       result=new{thread=new{id=session},model="model",cwd,sandbox=new{type="dangerFullAccess"},approvalPolicy="never"};
     }else if(method=="session/prompt"){
       Require(a["sessionId"]==session);
       Acp("foreign","edit",40,false);Acp(session,"unknown",41,false);
       Acp(session,"edit",42,true);Acp(session,"edit",42,false);Acp(session,"execute",43,true);
       Write(id,(string)a["prompt"][0]["text"]);
       Send(new{jsonrpc="2.0",method="session/update",@params=new{sessionId=session,update=new{sessionUpdate="agent_message_chunk",content=new{text="verified"}}}});
       result=new{stopReason="end_turn"};
     }else if(method=="turn/start"){
       Require(a["threadId"]==session);
       Send(new{jsonrpc="2.0",id=rid,result=new{turn=new{id=turn}}});
       Write(id,(string)a["input"][0]["text"]);
       Send(new{method="item/agentMessage/delta",@params=new{threadId=session,turnId=turn,itemId="answer",delta="verified"}});
       Send(new{method="turn/completed",@params=new{threadId=session,turn=new{id=turn,status="completed"}}});
       continue;
     }else return 7;
     Send(new{jsonrpc="2.0",id=rid,result});
   }
   return 0;
 }
}