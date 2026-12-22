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
   if(id=="dsh")Require(args[0]=="--expose-internals"&&args[1].EndsWith("cli.js")&&Env("ELECTRON_RUN_AS_NODE")=="1");
   if(line.EndsWith("--version")){Console.WriteLine(id+" 1.2.3");return 0;}
   if(line.EndsWith("status --format json")){Send(new{status="authenticated",isAuthenticated=true});return 0;}
   if(line=="auth whoami --pure"){Console.WriteLine("Logged in as fixture");return 0;}
   if(line.EndsWith("--help")){Console.WriteLine("headless --json --permission-mode --approval-policy never");return 0;}
   if(line.EndsWith("--dump-config")){
     Console.WriteLine("- id: agent-default-model\nprovider: deepseek-official\nmodel: model\nname: @deepseek-ai/dsh-llm-deepseek-api-key\napiKeyEnv: DEEPSEEK_API_KEY\ndanger-full-access:\n  sandbox: danger-full-access\n  approval: never");
     return 0;
   }
   string session=Guid.NewGuid().ToString(),turn=Guid.NewGuid().ToString();
   if(id=="dsh"&&!line.EndsWith(" acp")){
     Require(line.EndsWith("headless --permission-mode danger-full-access --approval-policy never --json -"));
     string command=Console.In.ReadToEnd();Write(id,command);
     Send(new{type="session",sessionId=session});
     Send(new{type="final",sessionId=session,reason=new{kind="completed"},text="verified"});
     return 0;
   }
   Require(id=="codex"?line=="app-server --listen stdio://":id=="xiaomi"?line=="acp --pure":id=="dsh"?line.EndsWith("cli.js acp"):line.EndsWith("index.js acp"));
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
       var options=new[]{new{value="[\"deepseek-official\",\"model\"]"},new{value="[\"deepseek-official\",\"second\"]"}};
       result=new{sessionId=session,configOptions=new[]{new{id="model",options=new[]{new{group="deepseek-official",options}}}}};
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