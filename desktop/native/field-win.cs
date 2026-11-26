using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Automation;

// Development destination only. Windows' own Notepad, never a browser, an
// EMR, an elevated helper, another patient's chart or a password control.
class GptdocField {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder text,int max);
  static string WindowTitle(IntPtr h){var text=new StringBuilder(1024);int n=GetWindowText(h,text,1024);if(n<=0||n>=1023)throw new Exception();return text.ToString();}
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window,out uint pid);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder name,int max);
  [DllImport("user32.dll",EntryPoint="GetWindowLongW")] static extern int GetWindowLong(IntPtr h,int index);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint flag);
  [StructLayout(LayoutKind.Sequential)] struct Gui {public int cbSize, flags;public IntPtr active,focus,capture,menu,move,caret;public int left,top,right,bottom;}
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint id, ref Gui info);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr h,uint msg,IntPtr w,string value,uint flags,uint timeout,out IntPtr result);
  static bool Allowed(uint pid) {
    string exe=Path.GetFullPath(Process.GetProcessById((int)pid).MainModule.FileName);
    string system=Environment.GetFolderPath(Environment.SpecialFolder.System);
    string windows=Environment.GetFolderPath(Environment.SpecialFolder.Windows);
    string apps=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"WindowsApps")+Path.DirectorySeparatorChar;
    return String.Equals(exe,Path.Combine(system,"notepad.exe"),StringComparison.OrdinalIgnoreCase) ||
      String.Equals(exe,Path.Combine(windows,"notepad.exe"),StringComparison.OrdinalIgnoreCase) ||
      (exe.StartsWith(apps+"Microsoft.WindowsNotepad_",StringComparison.OrdinalIgnoreCase) &&
       exe.EndsWith(@"__8wekyb3d8bbwe\Notepad\Notepad.exe",StringComparison.OrdinalIgnoreCase));
  }
  // Recent Notepad may expose a native RichEdit document without UIA ValuePattern.
  // Accept only its actual focused child HWND, never a parent or arbitrary message.
  static IntPtr NativeBlank(IntPtr win,uint pid,AutomationElement f) {
    IntPtr h=new IntPtr(f.Current.NativeWindowHandle);uint owner;uint thread=GetWindowThreadProcessId(h,out owner);
    var gui=new Gui();gui.cbSize=Marshal.SizeOf(typeof(Gui));var name=new StringBuilder(96);
    if(h==IntPtr.Zero||owner!=pid||thread==0||!GetGUIThreadInfo(thread,ref gui)||gui.focus!=h||
       GetAncestor(h,2)!=win||GetClassName(h,name,96)==0||
       !(name.ToString()=="RichEditD2DPT"||name.ToString()=="Edit")||(GetWindowLong(h,-16)&(0x20|0x800))!=0)throw new Exception();
    IntPtr length;if(SendMessageTimeout(h,0x000E,IntPtr.Zero,null,2,500,out length)==IntPtr.Zero||length!=IntPtr.Zero)throw new Exception();
    return h;
  }
  static Action<string> Check(IntPtr win,uint pid,AutomationElement original) {
    if(GetForegroundWindow()!=win)throw new Exception();
    var f=AutomationElement.FocusedElement;
    if(f==null||!Automation.Compare(original,f)||f.Current.ProcessId!=(int)pid||
       (f.Current.ControlType!=ControlType.Edit&&f.Current.ControlType!=ControlType.Document)||!f.Current.HasKeyboardFocus||!f.Current.IsEnabled||
       f.Current.IsPassword)throw new Exception();
    object pattern;
    if(!f.TryGetCurrentPattern(ValuePattern.Pattern,out pattern)||f.Current.ControlType==ControlType.Document){
      var h=NativeBlank(win,pid,f);return text=>{
        if(NativeBlank(win,pid,f)!=h)throw new Exception();IntPtr ok;
        if(SendMessageTimeout(h,0x000C,IntPtr.Zero,text,2,750,out ok)==IntPtr.Zero||ok==IntPtr.Zero)throw new Exception();
      };
    }
    if(f.GetCurrentPropertyValue(AutomationElement.IsPasswordProperty,true) as bool?!=false)throw new Exception();
    var value=(ValuePattern)pattern;
    if(value.Current.IsReadOnly||value.Current.Value!="")throw new Exception();
    return text=>value.SetValue(text);
  }
  [MTAThread] static int Main(){
    try{
      var win=GetForegroundWindow();uint pid;GetWindowThreadProcessId(win,out pid);
      if(win==IntPtr.Zero||!Allowed(pid))return 1;
      var title=WindowTitle(win);var f=AutomationElement.FocusedElement;Check(win,pid,f);
      int lost=0;
      AutomationFocusChangedEventHandler focus=(s,e)=>{try{if(!Automation.Compare(f,s as AutomationElement))Interlocked.Exchange(ref lost,1);}catch{Interlocked.Exchange(ref lost,1);}};
      Automation.AddAutomationFocusChangedEventHandler(focus);
      try{
        Check(win,pid,f);Console.WriteLine("READY");Console.Out.Flush();
        var input=Task.Run(()=>Console.ReadLine());var clock=Stopwatch.StartNew();
        while(!input.Wait(80)){if(clock.Elapsed.TotalSeconds>45||Interlocked.CompareExchange(ref lost,0,0)!=0||WindowTitle(win)!=title)return 1;Check(win,pid,f);}
        var line=input.Result;if(line==null||line.Length>3200)return 1;
        var text=new UTF8Encoding(false,true).GetString(Convert.FromBase64String(line));
        if(String.IsNullOrWhiteSpace(text)||text.Length>600||System.Text.RegularExpressions.Regex.IsMatch(text,@"[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]"))return 1;
        var field=Check(win,pid,f);if(Interlocked.CompareExchange(ref lost,0,0)!=0||WindowTitle(win)!=title)return 1;
        field(text);Console.WriteLine("INSERTED");Console.Out.Flush();return 0;
      }finally{Automation.RemoveAutomationFocusChangedEventHandler(focus);}
    }catch{return 1;}
  }
}
