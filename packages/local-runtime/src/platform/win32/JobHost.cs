using System.IO;
using System.IO.Pipes;
using System.Security.AccessControl;
using System.Security.Principal;
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.ComponentModel;

// Build with the inbox .NET Framework csc.exe. Each invocation owns exactly one
// unnamed, non-inheritable job handle. Even a host crash closes that handle.
class JobHost {
 [StructLayout(LayoutKind.Sequential)] struct Basic {
   public long perProcess,perJob;
   public uint flags;
   public UIntPtr min,max;
   public uint active;
   public UIntPtr affinity;
   public uint priority,scheduling;
 }
 [StructLayout(LayoutKind.Sequential)] struct Limits {
   public Basic basic;
   public ulong readOps,writeOps,otherOps,readBytes,writeBytes,otherBytes;
   public UIntPtr memory,jobMemory,peak,jobPeak;
 }
 [StructLayout(LayoutKind.Sequential)] struct Start {
   public int cb;
   public IntPtr reserved,desktop,title;
   public uint x,y,w,h,cx,cy,fill,flags;
   public ushort show,bytes;
   public IntPtr data,input,output,error;
 }
 [StructLayout(LayoutKind.Sequential)] struct Proc {
   public IntPtr process,thread;
   public uint pid,tid;
 }
 [StructLayout(LayoutKind.Sequential)] struct Accounting {
   public long user,kernel,periodUser,periodKernel;
   public uint faults,total,active,terminated;
 }
 const string K="kernel32.dll";
 [DllImport(K,SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attr,string name);
 [DllImport(K,SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job,int kind,ref Limits limits,int size);
 [DllImport(K,SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job,int kind,out Accounting info,int size,IntPtr length);
 [DllImport(K,SetLastError=true,CharSet=CharSet.Unicode)] static extern bool CreateProcess(string exe,StringBuilder line,IntPtr p,IntPtr t,bool inherit,uint flags,IntPtr env,string cwd,ref Start si,out Proc pi);
 [DllImport(K,SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr p);
 [DllImport(K)] static extern uint ResumeThread(IntPtr t);
 [DllImport(K)] static extern bool TerminateProcess(IntPtr p,uint code);
 [DllImport(K)] static extern uint WaitForSingleObject(IntPtr p,uint ms);
 [DllImport(K)] static extern bool GetExitCodeProcess(IntPtr p,out uint code);
 [DllImport(K)] static extern IntPtr GetStdHandle(int kind);
 [DllImport(K)] static extern bool SetHandleInformation(IntPtr handle,uint mask,uint flags);
 [DllImport(K)] static extern bool CloseHandle(IntPtr handle);
 static void Check(bool ok){if(!ok)throw new Win32Exception();}
 static string Quote(string arg) {
   var s=new StringBuilder("\""); int slash=0;
   foreach(var c in arg) {
     if(c=='\\'){slash++;continue;}
     s.Append('\\',c=='"'?2*slash+1:slash).Append(c);slash=0;
   }
   return s.Append('\\',2*slash).Append('"').ToString();
 }

 [StructLayout(LayoutKind.Sequential)] struct Security {
   public IntPtr sid,caps; public uint count,reserved;
 }
 [StructLayout(LayoutKind.Sequential)] struct Extended { public Start basic;public IntPtr attributes; }
 [DllImport(K,SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr ptr,int count,int flags,ref IntPtr size);
 [DllImport(K,SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr ptr,uint flags,IntPtr key,IntPtr value,IntPtr length,IntPtr old,IntPtr result);
 [DllImport(K,SetLastError=true,CharSet=CharSet.Unicode,EntryPoint="CreateProcessW",ExactSpelling=true)] static extern bool CreateSandbox(string exe,StringBuilder line,IntPtr p,IntPtr t,bool inherit,uint flags,IntPtr env,string cwd,ref Extended si,out Proc pi);
 [DllImport(K,SetLastError=true)] static extern bool TerminateJobObject(IntPtr job,uint code);
 [DllImport(K)] static extern bool IsProcessInJob(IntPtr p,IntPtr job,out bool inJob);
 [DllImport("advapi32.dll",SetLastError=true)] static extern bool OpenProcessToken(IntPtr process,uint rights,out IntPtr token);
 [DllImport("advapi32.dll",SetLastError=true)] static extern bool GetTokenInformation(IntPtr token,int cls,out int value,int size,out int length);
 static string profile;
 [DllImport("userenv.dll",CharSet=CharSet.Unicode)] static extern int CreateAppContainerProfile(string name,string display,string description,IntPtr caps,uint count,out IntPtr sid);
 [DllImport("userenv.dll",CharSet=CharSet.Unicode)] static extern int DeleteAppContainerProfile(string name);
 static void SafeDirectory(string path){
   for(DirectoryInfo d=new DirectoryInfo(path);d!=null;d=d.Parent)
     Check((d.Attributes&FileAttributes.ReparsePoint)==0);
 }
 static void GrantRead(string root, SecurityIdentifier sid){
   SafeDirectory(root);
   var access=Directory.GetAccessControl(root);
   var inherit=InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit;
   access.AddAccessRule(new FileSystemAccessRule(sid,FileSystemRights.Write|FileSystemRights.Delete|FileSystemRights.DeleteSubdirectoriesAndFiles|FileSystemRights.ChangePermissions|FileSystemRights.TakeOwnership,inherit,PropagationFlags.None,AccessControlType.Deny));
   access.AddAccessRule(new FileSystemAccessRule(sid,FileSystemRights.ReadAndExecute,inherit,PropagationFlags.None,AccessControlType.Allow));
   Directory.SetAccessControl(root,access);
 }
 [StructLayout(LayoutKind.Sequential)] struct Capability { public IntPtr sid; public uint attributes; }
 static FileStream credential;
 static void GrantState(string root,SecurityIdentifier sid){
   var state=Path.Combine(root,"state");
   Check(Environment.GetEnvironmentVariable("CODEX_HOME")==state);
   SafeDirectory(state);
   var owner=WindowsIdentity.GetCurrent().User;
   var inherit=InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit;
   var acl=new DirectorySecurity();
   acl.SetAccessRuleProtection(true,false);
   acl.AddAccessRule(new FileSystemAccessRule(owner,FileSystemRights.FullControl,inherit,PropagationFlags.None,AccessControlType.Allow));
   acl.AddAccessRule(new FileSystemAccessRule(sid,FileSystemRights.ReadAndExecute|FileSystemRights.Write,inherit,PropagationFlags.None,AccessControlType.Allow));
   acl.AddAccessRule(new FileSystemAccessRule(sid,FileSystemRights.Delete,inherit,PropagationFlags.InheritOnly,AccessControlType.Allow));
   Directory.SetAccessControl(state,acl);
   // GetTempPathW in a lowbox resolves under LOCALAPPDATA, regardless of TMP.
   Directory.CreateDirectory(Path.Combine(state,"Packages",profile,"AC","Temp"));
   var source=Environment.GetEnvironmentVariable("TL_AUTH_SOURCE");
   Environment.SetEnvironmentVariable("TL_AUTH_SOURCE",null);
   if(String.IsNullOrEmpty(source))return;
   SafeDirectory(Path.GetDirectoryName(source));
   Check(Path.GetFileName(source)=="auth.json" && (File.GetAttributes(source)&FileAttributes.ReparsePoint)==0);
   var path=Path.Combine(state,"auth.json");
   using(var input=new FileStream(source,FileMode.Open,FileAccess.Read,FileShare.Read)){
     Check(input.Length>0 && input.Length<=65536);
     var auth=new FileSecurity();
     auth.SetAccessRuleProtection(true,false);
     auth.AddAccessRule(new FileSystemAccessRule(owner,FileSystemRights.FullControl,AccessControlType.Allow));
     auth.AddAccessRule(new FileSystemAccessRule(sid,FileSystemRights.Read,AccessControlType.Allow));
     credential=new FileStream(path,FileMode.CreateNew,FileSystemRights.Read|FileSystemRights.Write|FileSystemRights.Delete,FileShare.Read|FileShare.Delete,4096,FileOptions.DeleteOnClose,auth);
     input.CopyTo(credential);credential.Flush();
   }
 }
 static Proc Sandbox(string job,string exe,StringBuilder cmd,Start startup){
   // Keep the engine and snapshot RX. Only state has a protected, private writable ACL.
   var cwd=Directory.GetCurrentDirectory();
   var root=Directory.GetParent(cwd).FullName;
   Check(Path.GetFileName(root)=="tl-"+job && Path.GetFileName(cwd)=="work" && Path.Combine(root,"engine.exe")==exe);
   IntPtr sid;
   var name="torchling."+job;Check(CreateAppContainerProfile(name,name,name,IntPtr.Zero,0,out sid)==0);profile=name;
   var identity=new SecurityIdentifier(sid);
   // Check the complete staged runtime (including node_modules), not only work.
   int budget=2048;Inspect(cwd,ref budget);
   int staged=15000;Inspect(root,ref staged,true);
   GrantRead(root,identity);
   GrantState(root,identity);
   var security=new Security{sid=sid};
   if(Environment.GetEnvironmentVariable("TL_INTERNET_CLIENT")=="1"){
     // internetClient only. No privateNetworkClientServer or inbound capability.
     var internet=new SecurityIdentifier("S-1-15-3-1");
     var bytes=new byte[internet.BinaryLength];
     internet.GetBinaryForm(bytes,0);
     var cap=new Capability{sid=Marshal.AllocHGlobal(bytes.Length),attributes=4};
     Marshal.Copy(bytes,0,cap.sid,bytes.Length);
     security.caps=Marshal.AllocHGlobal(Marshal.SizeOf(cap));
     Marshal.StructureToPtr(cap,security.caps,false);
     security.count=1;
   }
   var raw=Marshal.AllocHGlobal(Marshal.SizeOf(security));
   Marshal.StructureToPtr(security,raw,false);
   var s=new Extended{basic=startup};
   s.basic.cb=Marshal.SizeOf(s);
   IntPtr size=IntPtr.Zero;
   InitializeProcThreadAttributeList(IntPtr.Zero,1,0,ref size);
   s.attributes=Marshal.AllocHGlobal(size);
   Check(InitializeProcThreadAttributeList(s.attributes,1,0,ref size));
   Check(UpdateProcThreadAttribute(s.attributes,0,new IntPtr(0x20009),raw,new IntPtr(Marshal.SizeOf(security)),IntPtr.Zero,IntPtr.Zero));
   Proc p;
   Check(CreateSandbox(exe,cmd,IntPtr.Zero,IntPtr.Zero,true,0x08080004,IntPtr.Zero,cwd,ref s,out p));
   return p;
 }
 static long Now(){return (DateTime.UtcNow.Ticks-621355968000000000L)/10000;}
 static long deadline;
 static long mono;
 static readonly object gate=new object();
 static void Permit(string text){
   long until;
   lock(gate){
     if(!Int64.TryParse(text,out until)||until<=Now()||until>Now()+4200||deadline!=0&&(Expired()||until<deadline)){
       deadline=-1;return;
     }
     deadline=until;
     mono=System.Diagnostics.Stopwatch.GetTimestamp()+Math.Max(0,until-Now())*System.Diagnostics.Stopwatch.Frequency/1000;
   }
 }
 static bool Expired(){lock(gate)return Now()>=deadline||System.Diagnostics.Stopwatch.GetTimestamp()>=mono;}
 static void Inspect(string root,ref int budget,bool staged=false){
   SafeDirectory(root);
   foreach(var path in Directory.EnumerateFileSystemEntries(root)){
     var attrs=File.GetAttributes(path);
     Check(--budget>=0 && (attrs&FileAttributes.ReparsePoint)==0);
     if((attrs&FileAttributes.Directory)!=0&&(staged||(Path.GetFileName(path)!=".git"&&Path.GetFileName(path)!="node_modules")))Inspect(path,ref budget,staged);
   }
 }
 static int Main(string[] args){
   if(args.Length==1&&args[0]=="inspect"){
     try{Console.InputEncoding=new UTF8Encoding(false,true);int budget=2048;Inspect(Console.ReadLine(),ref budget);return 0;}catch{return 125;}
   }
   IntPtr job=CreateJobObject(IntPtr.Zero,null); Proc p=new Proc();
   try {
     Guid id=Guid.ParseExact(args[0],"D");
     Check(job!=IntPtr.Zero && Environment.Is64BitProcess);
     bool sandbox=args[1]=="readonly"||args[1]=="tree";
     Check(sandbox||args[1]=="managed");
     var pipe=new NamedPipeClientStream(".","tl-"+id.ToString(),PipeDirection.In);
     pipe.Connect(5000);
     var input=new StreamReader(pipe);
     if(sandbox) Permit(input.ReadLine());
     else deadline=mono=Int64.MaxValue;
     var monitor=new System.Threading.Thread(delegate(){
       try{for(;;){string line=input.ReadLine();if(line==null||line=="stop")break;if(sandbox)Permit(line);}}
       catch(Exception){}finally{lock(gate)deadline=-1;}
     });
     monitor.IsBackground=true; monitor.Start();
     var limits=new Limits();limits.basic.flags=0x2000;
     if(args[1]=="readonly"){limits.basic.flags|=8;limits.basic.active=16;}
     Check(SetInformationJobObject(job,9,ref limits,Marshal.SizeOf(limits)));
     var s=new Start();s.cb=Marshal.SizeOf(s);s.flags=0x100;
     s.input=GetStdHandle(-10);s.output=GetStdHandle(-11);s.error=IntPtr.Zero;
     Check(SetHandleInformation(s.input,1,1)&&SetHandleInformation(s.output,1,1));
     Check(SetHandleInformation(GetStdHandle(-12),1,0));
     var cmd=new StringBuilder();
     for(int i=2;i<args.Length;i++)cmd.Append(Quote(args[i])).Append(' ');
     Check(!Expired());
     if(sandbox)p=Sandbox(args[0],args[2],cmd,s);
     else Check(CreateProcess(args[2],cmd,IntPtr.Zero,IntPtr.Zero,true,0x08000004,IntPtr.Zero,null,ref s,out p));
     Check(AssignProcessToJobObject(job,p.process));
     bool assigned;
     Check(IsProcessInJob(p.process,job,out assigned)&&assigned);
     if(sandbox){
       IntPtr token; int flag,size;
       Check(OpenProcessToken(p.process,8,out token));
       Check(GetTokenInformation(token,29,out flag,4,out size)&&flag==1);
       CloseHandle(token);
     }
     Console.Error.WriteLine("{\"job\":\""+id+"\",\"pid\":"+p.pid+",\"started\":\""+DateTime.UtcNow.Ticks+"\",\"mode\":\""+args[1]+"\"}");
     Check(!Expired()&&ResumeThread(p.thread)!=UInt32.MaxValue);
     bool killed=false;
     Accounting info;uint peak=0;
     for(;;){
       Check(QueryInformationJobObject(job,1,out info,Marshal.SizeOf(typeof(Accounting)),IntPtr.Zero));
       peak=Math.Max(peak,info.active);
       if(info.active==0)break;
       if(!killed&&(Expired()||WaitForSingleObject(p.process,0)==0)){
         Check(TerminateJobObject(job,124));killed=true;
       }
       System.Threading.Thread.Sleep(10);
     }
     Check(WaitForSingleObject(p.process,1000)==0);
     uint code;Check(GetExitCodeProcess(p.process,out code));
     if(profile!=null){Check(DeleteAppContainerProfile(profile)==0);profile=null;}
     Console.Error.WriteLine("{\"job\":\""+id+"\",\"active\":0,\"total\":"+info.total+",\"peak\":"+peak+",\"mainExited\":true}");
     return (int)code;
   }catch(Exception e){
     if(p.process!=IntPtr.Zero){TerminateProcess(p.process,125);WaitForSingleObject(p.process,1000);}
     Console.Error.WriteLine("{\"failure\":"+e.HResult+"}");
     return 125;
   }finally{if(credential!=null)credential.Dispose();CloseHandle(p.thread);CloseHandle(p.process);CloseHandle(job);if(profile!=null)DeleteAppContainerProfile(profile);}
 }
}
