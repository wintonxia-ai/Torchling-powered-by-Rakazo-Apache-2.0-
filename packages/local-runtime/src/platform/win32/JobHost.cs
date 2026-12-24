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
 [DllImport(K,CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateFile(string path,uint access,uint share,IntPtr security,uint creation,uint flags,IntPtr template);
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
   if(profile==null){LowState(state);return;}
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
 // A separate low-integrity job is used only for the pinned Bun runtime.
 // Give the new directory a private DACL *at creation*. Never change a volume
 // or an existing ancestor, even temporarily. Fail on collisions.
 [StructLayout(LayoutKind.Sequential)] struct Attributes {
   public int length; public IntPtr ptr; public int inherit;
 }
 [StructLayout(LayoutKind.Sequential)] struct Net {public ulong bytes;public uint flags;public byte dscp;}
 [DllImport(K,SetLastError=true,CharSet=CharSet.Unicode)] static extern bool CreateDirectory(string path,ref Attributes attr);
 [DllImport(K,SetLastError=true,EntryPoint="SetInformationJobObject")] static extern bool LimitNetwork(IntPtr job,int kind,ref Net net,int size);
 [DllImport(K,SetLastError=true,EntryPoint="QueryInformationJobObject")] static extern bool ReadNetwork(IntPtr job,int kind,out Net net,int size,IntPtr length);
 const string Adv="advapi32.dll";
 [DllImport(Adv,SetLastError=true)] static extern bool CreateRestrictedToken(IntPtr token,uint flags,uint deny,IntPtr disabled,uint remove,IntPtr privileges,uint count,[In] Capability[] restrict,out IntPtr restricted);
 [DllImport(Adv)] static extern bool IsTokenRestricted(IntPtr token);
 [DllImport(Adv,SetLastError=true,EntryPoint="SetTokenInformation")] static extern bool SetLabel(IntPtr token,int cls,ref Capability data,int size);
 [DllImport(Adv,SetLastError=true,EntryPoint="SetTokenInformation")] static extern bool SetDefault(IntPtr token,int cls,ref IntPtr data,int size);
 [DllImport(Adv,SetLastError=true,EntryPoint="GetTokenInformation")] static extern bool ReadLabel(IntPtr token,int cls,IntPtr data,int size,out int length);
 [DllImport(Adv,SetLastError=true,CharSet=CharSet.Unicode)] static extern bool CreateProcessAsUser(IntPtr token,string exe,StringBuilder line,ref Attributes process,ref Attributes thread,bool inherit,uint flags,IntPtr env,string cwd,ref Extended si,out Proc pi);
 [DllImport(Adv,SetLastError=true,CharSet=CharSet.Unicode)] static extern bool ConvertStringSecurityDescriptorToSecurityDescriptor(string str,uint revision,out IntPtr sd,IntPtr len);
 [DllImport(Adv,SetLastError=true)] static extern bool GetSecurityDescriptorSacl(IntPtr sd,out bool present,out IntPtr acl,out bool defaulted);
 [DllImport(Adv,CharSet=CharSet.Unicode)] static extern uint SetNamedSecurityInfo(string path,int type,uint info,IntPtr owner,IntPtr group,IntPtr dacl,IntPtr sacl);
 // This single-use host owns the native startup buffers until process exit.
 static IntPtr Save(byte[] bytes){
   var ptr=Marshal.AllocHGlobal(bytes.Length);Marshal.Copy(bytes,0,ptr,bytes.Length);return ptr;
 }
 static Attributes SecurityAttributes(RawSecurityDescriptor sd){
   var data=new byte[sd.BinaryLength];sd.GetBinaryForm(data,0);
   return new Attributes{length=Marshal.SizeOf(typeof(Attributes)),ptr=Save(data)};
 }
 static string StagePath(string job){
   return Path.Combine(Path.GetPathRoot(Environment.SystemDirectory),"tl-"+Guid.ParseExact(job,"D").ToString());
 }
 static void Reserve(string job){
   string owner=WindowsIdentity.GetCurrent().User.Value;
   var attr=SecurityAttributes(new RawSecurityDescriptor("D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;"+owner+")"));
   Check(CreateDirectory(StagePath(job),ref attr));
 }
 static void LowState(string dir){
   IntPtr sd,acl;bool present,defaulted;
   Check(ConvertStringSecurityDescriptorToSecurityDescriptor("S:(ML;OICI;NW;;;LW)",1,out sd,IntPtr.Zero));
   Check(GetSecurityDescriptorSacl(sd,out present,out acl,out defaulted)&&present);
   Check(SetNamedSecurityInfo(dir,1,0x10,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,acl)==0);
 }
 static Capability Cap(SecurityIdentifier sid,uint attrs){
   var bytes=new byte[sid.BinaryLength];sid.GetBinaryForm(bytes,0);
   return new Capability{sid=Save(bytes),attributes=attrs};
 }
 static void CheckRestricted(IntPtr token){
   int size,app;IntPtr label=Marshal.AllocHGlobal(256);
   Check(IsTokenRestricted(token)&&GetTokenInformation(token,29,out app,4,out size)&&app==0);
   Check(ReadLabel(token,25,label,256,out size));
   Check(new SecurityIdentifier(Marshal.ReadIntPtr(label)).Value=="S-1-16-4096");
 }
 static Proc Restricted(SecurityIdentifier id,string exe,StringBuilder cmd,string cwd,Start startup){
   IntPtr src,token;
   Check(OpenProcessToken(System.Diagnostics.Process.GetCurrentProcess().Handle,0x8b,out src));
   // DISABLE_MAX_PRIVILEGE, two-pass access checks (not WRITE_RESTRICTED).
   // Users is needed to stat the volume and read Windows libraries. This also
   // permits reads of other Users-readable files, unlike an AppContainer.
   var caps=new[]{Cap(id,0),Cap(new SecurityIdentifier("S-1-5-12"),0),Cap(new SecurityIdentifier("S-1-5-32-545"),0)};
   Check(CreateRestrictedToken(src,1,0,IntPtr.Zero,0,IntPtr.Zero,(uint)caps.Length,caps,out token));
   CloseHandle(src);
   try {
     var low=new SecurityIdentifier("S-1-16-4096");var label=Cap(low,32);
     Check(SetLabel(token,25,ref label,Marshal.SizeOf(label)+low.BinaryLength));
     CheckRestricted(token);
     // Allow the restricted process to open its own handles. No grants to
     // Users on the task's process, threads, private state or snapshot.
     var sd=new RawSecurityDescriptor("D:P(A;;GA;;;SY)(A;;GA;;;"+WindowsIdentity.GetCurrent().User.Value+")(A;;GA;;;"+id.Value+")");
     var acl=sd.DiscretionaryAcl;var data=new byte[acl.BinaryLength];acl.GetBinaryForm(data,0);
     var ptr=Save(data);Check(SetDefault(token,6,ref ptr,IntPtr.Size));
     var attr=SecurityAttributes(sd);
     var s=new Extended{basic=startup};s.basic.cb=Marshal.SizeOf(s);
     IntPtr size=IntPtr.Zero;
     InitializeProcThreadAttributeList(IntPtr.Zero,1,0,ref size);
     s.attributes=Marshal.AllocHGlobal(size);
     Check(InitializeProcThreadAttributeList(s.attributes,1,0,ref size));
     // PROC_THREAD_ATTRIBUTE_CHILD_PROCESS_POLICY: no child processes.
     Check(UpdateProcThreadAttribute(s.attributes,0,new IntPtr(0x2000e),Save(BitConverter.GetBytes(1)),new IntPtr(4),IntPtr.Zero,IntPtr.Zero));
     Proc p;
     // Detached, suspended, extended startup info. No console helper.
     Check(CreateProcessAsUser(token,exe,cmd,ref attr,ref attr,true,0x0008000c,IntPtr.Zero,cwd,ref s,out p));
     return p;
   }finally{CloseHandle(token);}
 }
 static SecurityIdentifier writeSid;
 static string sourceRoot;
 [DllImport(Adv,SetLastError=true)] static extern bool ImpersonateLoggedOnUser(IntPtr token);
 [DllImport(Adv,SetLastError=true)] static extern bool RevertToSelf();
 // Configure only disposable resources. Never rewrite the user's ACLs.
 static void Seal(string dir,SecurityIdentifier sid,FileSystemRights rights){
   SafeDirectory(dir);
   var flags=InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit;
   var acl=Directory.GetAccessControl(dir);
   acl.AddAccessRule(new FileSystemAccessRule(sid,rights,flags,PropagationFlags.None,AccessControlType.Deny));
   Directory.SetAccessControl(dir,acl);
   VerifySeal(dir,sid,rights);
 }
 static void VerifySeal(string dir,SecurityIdentifier sid,FileSystemRights rights){
   var flags=InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit;
   var actual=Directory.GetAccessControl(dir);
   Check(actual.AreAccessRulesCanonical);
   foreach(FileSystemAccessRule rule in actual.GetAccessRules(true,false,typeof(SecurityIdentifier))){
     if(rule.IdentityReference.Equals(sid)&&rule.AccessControlType==AccessControlType.Deny&&
        rule.InheritanceFlags==flags&&rule.PropagationFlags==PropagationFlags.None&&
        (rule.FileSystemRights&rights)==rights)return;
   }
   throw new UnauthorizedAccessException();
 }
 const FileSystemRights noWrite=FileSystemRights.Write|FileSystemRights.Delete|FileSystemRights.DeleteSubdirectoriesAndFiles|FileSystemRights.ChangePermissions|FileSystemRights.TakeOwnership;
 static bool StillSealed(){
   try{
     var work=Directory.GetCurrentDirectory();
     VerifySeal(work,writeSid,noWrite);
     VerifySeal(Path.Combine(Directory.GetParent(work).FullName,"private"),writeSid,FileSystemRights.FullControl);
     return true;
   }catch{return false;}
 }
 static void RequireDenied(string dir,uint access){
   IntPtr h=CreateFile(dir,access,7,IntPtr.Zero,3,0x02200000,IntPtr.Zero);
   int err=Marshal.GetLastWin32Error();
   if(h!=new IntPtr(-1))CloseHandle(h);
   Check(h==new IntPtr(-1)&&err==5);
 }
 static void CheckWriteToken(IntPtr token){
   int size;
   var data=Marshal.AllocHGlobal(4096);
   Check(ReadLabel(token,31,data,4096,out size)&&new SecurityIdentifier(Marshal.ReadIntPtr(data)).Equals(writeSid));
   Check(ReadLabel(token,30,data,4096,out size)&&Marshal.ReadInt32(data)==0);
   string cwd=Directory.GetCurrentDirectory();
   string meta=Path.Combine(Directory.GetParent(cwd).FullName,"private");
   var paths=new[]{sourceRoot,Path.Combine(sourceRoot,".git"),cwd,meta};
   Check(ImpersonateLoggedOnUser(token));
   try{
     foreach(var dir in paths){
       RequireDenied(dir,2); // FILE_ADD_FILE
       RequireDenied(dir,4); // FILE_ADD_SUBDIRECTORY
       RequireDenied(dir,64); // FILE_DELETE_CHILD
       RequireDenied(dir,0x10000); // DELETE
       RequireDenied(dir,0x40000); // WRITE_DAC
       RequireDenied(dir,0x80000); // WRITE_OWNER
     }
   }finally{Check(RevertToSelf());}
 }
 static Proc Sandbox(string job,string exe,StringBuilder cmd,Start startup,bool restricted){
   // Keep the engine and snapshot RX. Only state has a protected, private writable ACL.
   var cwd=Directory.GetCurrentDirectory();
   var root=Directory.GetParent(cwd).FullName;
   Check(Path.GetFileName(root)=="tl-"+job && Path.GetFileName(cwd)=="work" && Path.Combine(root,"engine.exe")==exe);
   IntPtr sid=IntPtr.Zero;
   SecurityIdentifier identity;
   if(restricted){
     Check(root==StagePath(job) && String.IsNullOrEmpty(Environment.GetEnvironmentVariable("TL_AUTH_SOURCE")));
     var key=Guid.NewGuid().ToByteArray();
     identity=new SecurityIdentifier("S-1-5-21-"+BitConverter.ToUInt32(key,0)+"-"+BitConverter.ToUInt32(key,4)+"-"+BitConverter.ToUInt32(key,8)+"-"+BitConverter.ToUInt32(key,12));
   }else{
     var name="torchling."+job;Check(CreateAppContainerProfile(name,name,name,IntPtr.Zero,0,out sid)==0);profile=name;
     identity=new SecurityIdentifier(sid);
   }
   // Check the complete staged runtime (including node_modules), not only work.
   int budget=2048;Inspect(cwd,ref budget);
   int staged=15000;Inspect(root,ref staged,true);
   GrantRead(root,identity);
   GrantState(root,identity);
   if(sourceRoot!=null){
     Check(!restricted);
     writeSid=identity;
     Seal(Path.Combine(root,"private"),identity,FileSystemRights.FullControl);
     Seal(cwd,identity,noWrite);
   }
   if(restricted)return Restricted(identity,exe,cmd,cwd,startup);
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
 [DllImport(K)] static extern void GetSystemTimePreciseAsFileTime(out long ticks);
 static long Now(){long ticks;GetSystemTimePreciseAsFileTime(out ticks);return (ticks-116444736000000000L)/10000;}
 static long deadline;
 static long mono;
 static readonly object gate=new object();
 static void Permit(string text){
   long until;
   lock(gate){
     if(!Int64.TryParse(text,out until)||until<=Now()||until>Now()+4000||deadline!=0&&(Expired()||until<deadline)){
       deadline=-1;return;
     }
     if(deadline==until)return;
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
 [StructLayout(LayoutKind.Sequential)] struct FileInfoByHandle {
   public uint attributes,createdLow,createdHigh,accessLow,accessHigh,writeLow,writeHigh,volume,sizeHigh,sizeLow,links,indexHigh,indexLow;
 }
 [DllImport(K,SetLastError=true)] static extern bool GetFileInformationByHandle(IntPtr handle,out FileInfoByHandle info);
 [DllImport(K,CharSet=CharSet.Unicode)] static extern uint GetDriveType(string path);
 // Keep each ancestor open without FILE_SHARE_DELETE for the host lifetime.
 // These non-inheritable handles are closed by Windows even on a host crash.
 static string HoldRoot(string path){
   Check(Path.IsPathRooted(path)&&Path.GetFullPath(path)==path&&path.Length>3&&path[1]==':'&&GetDriveType(Path.GetPathRoot(path))==3);
   var dirs=new System.Collections.Generic.Stack<string>();
   for(DirectoryInfo d=new DirectoryInfo(path);d!=null;d=d.Parent)dirs.Push(d.FullName);
   string key=null;
   while(dirs.Count>0){
     var handle=CreateFile(dirs.Pop(),128,3,IntPtr.Zero,3,0x02200000,IntPtr.Zero);
     Check(handle!=new IntPtr(-1));
     FileInfoByHandle f;
     Check(GetFileInformationByHandle(handle,out f));
     Check((f.attributes&0x410)==0x10);
     key=f.volume.ToString("x8")+f.indexHigh.ToString("x8")+f.indexLow.ToString("x8");
   }
   return key;
 }
 static FileStream writer;
 static System.Threading.Mutex physical;
 static void LockRoot(string path,string expected){
   string key=HoldRoot(path);
   Check(key==expected);
   bool owner;
   physical=new System.Threading.Mutex(true,@"Global\Torchling.Writer."+key,out owner);
   Check(owner);
   var parent=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
   Check(!String.IsNullOrEmpty(parent));
   SafeDirectory(parent);
   foreach(var part in new[]{"Torchling","locks"}){
     parent=Path.Combine(parent,part);
     Directory.CreateDirectory(parent);
     SafeDirectory(parent);
   }
   // The open file, not its existence, is the lock. No workspace cleanup.
   writer=new FileStream(Path.Combine(parent,key+".lock"),FileMode.CreateNew,FileAccess.ReadWrite,FileShare.None,4096,FileOptions.DeleteOnClose);
 }
 static void PlainEntries(string path,ref int budget,int depth){
   Check(depth<=48);
   foreach(var entry in Directory.EnumerateFileSystemEntries(path)){
     var attrs=File.GetAttributes(entry);
     Check(--budget>=0 && (attrs&FileAttributes.ReparsePoint)==0);
     if((attrs&FileAttributes.Directory)!=0)PlainEntries(entry,ref budget,depth+1);
   }
 }
 static int Main(string[] args){
   if(args.Length==2&&args[0]=="attributes"){
     try{
       var path=new UTF8Encoding(false,true).GetString(Convert.FromBase64String(Console.ReadLine()));
       Check(Path.IsPathRooted(path)&&Path.GetFullPath(path)==path);
       for(string part=path;!String.IsNullOrEmpty(part);part=Path.GetDirectoryName(part))
         Check((File.GetAttributes(part)&FileAttributes.ReparsePoint)==0);
       if(args[1]=="all"){int budget=8192;PlainEntries(path,ref budget,0);}
       else Check(args[1]=="one");
       Console.Write("ok");return 0;
     }catch{return 125;}
   }
   if(args.Length==2&&args[0]=="root"){
     try{Console.WriteLine(HoldRoot(args[1]));return 0;}catch{return 125;}
   }
   if(args.Length==2&&args[0]=="reserve"){
     try{Reserve(args[1]);return 0;}catch{return 125;}
   }
   if(args.Length==1&&args[0]=="inspect"){
     try{Console.InputEncoding=new UTF8Encoding(false,true);int budget=2048;Inspect(Console.ReadLine(),ref budget);return 0;}catch{return 125;}
   }
   IntPtr job=CreateJobObject(IntPtr.Zero,null),sink=IntPtr.Zero; Proc p=new Proc();
   try {
     Guid id=Guid.ParseExact(args[0],"D");
     Check(job!=IntPtr.Zero && Environment.Is64BitProcess);
     bool restricted=args[1]=="restricted";
     bool broker=args[1]=="brokered_write";
     bool sandbox=restricted||broker||args[1]=="readonly"||args[1]=="tree";
     bool native=args[1]=="full_access";
     bool leased=sandbox||native;
     Check(leased||args[1]=="managed");
     var pipe=new NamedPipeClientStream(".","tl-"+id.ToString(),PipeDirection.In);
     pipe.Connect(5000);
     var input=new StreamReader(pipe);
     if(leased) Permit(input.ReadLine());
     else deadline=mono=Int64.MaxValue;
     var monitor=new System.Threading.Thread(delegate(){
       try{for(;;){string line=input.ReadLine();if(line==null||line=="stop")break;if(leased)Permit(line);}}
       catch(Exception){}finally{lock(gate)deadline=-1;}
     });
     monitor.IsBackground=true; monitor.Start();
     var limits=new Limits();limits.basic.flags=0x2000;
     if(restricted||broker||args[1]=="readonly"){limits.basic.flags|=8;limits.basic.active=restricted?1u:16u;}
     if(restricted&&Environment.GetEnvironmentVariable("TL_INTERNET_CLIENT")!="1"){
       // Job QoS complements the offline HTTP settings. It is not a firewall.
       Environment.SetEnvironmentVariable("NO_PROXY","localhost,127.0.0.1");
       var net=new Net{bytes=0,flags=3};int n=Marshal.SizeOf(net);
       Check(LimitNetwork(job,32,ref net,n));
       Check(ReadNetwork(job,32,out net,n,IntPtr.Zero)&&net.bytes==0&&(net.flags&3)==3);
     }
     Check(SetInformationJobObject(job,9,ref limits,Marshal.SizeOf(limits)));
     var s=new Start();s.cb=Marshal.SizeOf(s);s.flags=0x100;
     s.input=GetStdHandle(-10);s.output=GetStdHandle(-11);
     // Detached Bun needs a valid stderr handle during startup.
     // Never share the host attestation channel with an engine.
     sink=CreateFile("NUL",0x40000000,3,IntPtr.Zero,3,0,IntPtr.Zero);
     Check(sink!=new IntPtr(-1)&&SetHandleInformation(sink,1,1));s.error=sink;
     if(native && (args[args.Length-1]=="--version" || args[args.Length-1]=="--help"))s.error=s.output;
     Check(SetHandleInformation(s.input,1,1)&&SetHandleInformation(s.output,1,1));
     Check(SetHandleInformation(GetStdHandle(-12),1,0));
     var cmd=new StringBuilder();
     string cwd=null;
     if(broker){
       Check(Environment.GetEnvironmentVariable("TL_INTERNET_CLIENT")=="0"&&String.IsNullOrEmpty(Environment.GetEnvironmentVariable("TL_AUTH_SOURCE")));
       sourceRoot=args[3];
       Check(HoldRoot(sourceRoot)==args[4]);
       HoldRoot(Path.Combine(sourceRoot,".git"));
       HoldRoot(Directory.GetCurrentDirectory());
     }
     if(native){
       cwd=args[3];
       Check(!Expired());
       LockRoot(cwd,args[4]);
       SafeDirectory(Path.GetDirectoryName(args[2]));
     }
     cmd.Append(Quote(args[2])).Append(' ');
     for(int i=(native||broker)?5:3;i<args.Length;i++)cmd.Append(Quote(args[i])).Append(' ');
     Check(!Expired());
     if(sandbox)p=Sandbox(args[0],args[2],cmd,s,restricted);
     else Check(CreateProcess(args[2],cmd,IntPtr.Zero,IntPtr.Zero,true,0x08000004,IntPtr.Zero,cwd,ref s,out p));
     Check(AssignProcessToJobObject(job,p.process));
     bool assigned;
     Check(IsProcessInJob(p.process,job,out assigned)&&assigned);
     if(sandbox){
       IntPtr token; int flag,size;
       Check(OpenProcessToken(p.process,broker?10u:8u,out token));
       if(restricted)CheckRestricted(token);
       else Check(GetTokenInformation(token,29,out flag,4,out size)&&flag==1);
       if(broker)CheckWriteToken(token);
       CloseHandle(token);
     }
     Console.Error.WriteLine("{\"job\":\""+id+"\",\"pid\":"+p.pid+",\"started\":\""+DateTime.UtcNow.Ticks+"\",\"mode\":\""+args[1]+"\""+(broker?",\"sid\":\""+writeSid.Value+"\",\"denyAce\":true,\"networkCaps\":0":"")+"}");
     Check(!Expired()&&ResumeThread(p.thread)!=UInt32.MaxValue);
     bool killed=false;int cycle=0;
     Accounting info;uint peak=0;
     for(;;){
       Check(QueryInformationJobObject(job,1,out info,Marshal.SizeOf(typeof(Accounting)),IntPtr.Zero));
       peak=Math.Max(peak,info.active);
       if(info.active==0)break;
       if(!killed&&(Expired()||WaitForSingleObject(p.process,0)==0||(broker&&cycle++%10==0&&!StillSealed()))){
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
   }finally{if(writer!=null)writer.Dispose();if(physical!=null)physical.Dispose();if(sink!=IntPtr.Zero&&sink!=new IntPtr(-1))CloseHandle(sink);if(credential!=null)credential.Dispose();CloseHandle(p.thread);CloseHandle(p.process);CloseHandle(job);if(profile!=null)DeleteAppContainerProfile(profile);}
 }
}
