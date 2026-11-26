import Cocoa
import ApplicationServices
import Darwin

// Only the Apple-supplied TextEdit. Do not prompt for or change OS permissions.
func attr(_ e: AXUIElement, _ key: String) -> CFTypeRef? {
    var v: CFTypeRef?
    return AXUIElementCopyAttributeValue(e,key as CFString,&v) == .success ? v : nil
}
func element(_ v: CFTypeRef?) -> AXUIElement? {
    guard let value=v, CFGetTypeID(value)==AXUIElementGetTypeID() else {return nil}
    return (value as! AXUIElement)
}
let sys=AXUIElementCreateSystemWide()
guard AXIsProcessTrusted(),let app=NSWorkspace.shared.frontmostApplication,
      app.bundleIdentifier=="com.apple.TextEdit", app.bundleURL?.standardizedFileURL.path=="/System/Applications/TextEdit.app",
      let original=element(attr(sys,kAXFocusedUIElementAttribute)) else {exit(1)}
let process=app.processIdentifier
let axApp=AXUIElementCreateApplication(process)
guard let win=element(attr(axApp,kAXFocusedWindowAttribute)),let title=attr(win,kAXTitleAttribute) as? String,!title.isEmpty else {exit(1)}
func check()->Bool {
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier==process,
          let w=element(attr(axApp,kAXFocusedWindowAttribute)),CFEqual(w,win),(attr(w,kAXTitleAttribute) as? String)==title,
          let f=element(attr(sys,kAXFocusedUIElementAttribute)),CFEqual(original,f),
          let role=attr(f,kAXRoleAttribute) as? String, [kAXTextAreaRole,kAXTextFieldRole].contains(role),
          (attr(f,kAXSubroleAttribute) as? String) != kAXSecureTextFieldSubrole,
          (attr(f,kAXEnabledAttribute) as? Bool)==true,(attr(f,kAXValueAttribute) as? String)=="" else {return false}
    var id:pid_t=0;var writable: DarwinBoolean=false
    return AXUIElementGetPid(f,&id) == .success && id==process &&
      AXUIElementIsAttributeSettable(f,kAXValueAttribute as CFString,&writable) == .success && writable.boolValue
}
guard check() else {exit(1)}
var observer: AXObserver?
guard AXObserverCreate(process,{_,_,_,_ in exit(1)},&observer) == .success,let obs=observer,
      AXObserverAddNotification(obs,axApp,kAXFocusedUIElementChangedNotification as CFString,nil) == .success,
      AXObserverAddNotification(obs,axApp,kAXFocusedWindowChangedNotification as CFString,nil) == .success else {exit(1)}
CFRunLoopAddSource(CFRunLoopGetCurrent(),AXObserverGetRunLoopSource(obs),.defaultMode)
guard check() else {exit(1)}
print("READY");fflush(stdout)
let start=ProcessInfo.processInfo.systemUptime
while ProcessInfo.processInfo.systemUptime-start<45 {
    CFRunLoopRunInMode(.defaultMode,0.06,false)
    guard check() else {exit(1)}
    var fd=pollfd(fd:STDIN_FILENO,events:Int16(POLLIN),revents:0)
    if poll(&fd,1,0)>0 {
        guard let line=readLine(),line.utf8.count<=3200,let bytes=Data(base64Encoded:line),
              let text=String(data:bytes,encoding:.utf8),!text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,
              text.utf16.count<=600,text.range(of:#"[\x00-\x09\x0b-\x1f\x7f-\x9f\x{202a}-\x{202e}\x{2066}-\x{2069}]"#,options:.regularExpression)==nil,
              check(),AXUIElementSetAttributeValue(original,kAXValueAttribute as CFString,text as CFString) == .success else {exit(1)}
        print("INSERTED");fflush(stdout);exit(0)
    }
}
exit(1)
