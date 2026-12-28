from pathlib import Path
# Apply to a copy of the exact v4 MainActivity smali directory.
import hashlib, sys
a=Path(sys.argv[1])
checks={'MainActivity.smali': '9586a827933ddf457f77edc6a2b9e328df5e4b632104580057851031a634858d', 'MainActivity$submitFinalReportAndWipeSession$10.smali': 'e574395fae704a53cf1e2a99e5e5d6b68dd7a48556187336dd58724fc6609bb4', 'MainActivity$Layer4ClosureContent$1$1$11$1$1.smali': '877928315a1a2fc6dd02bfa2a69a6af1fba6d0acae5a4b8432f106b217530589'}
for filename, digest in checks.items():
    if hashlib.sha256((a/filename).read_bytes()).hexdigest()!=digest:
        sys.exit("Version mismatch: "+filename)

lines=(a/'MainActivity.smali').read_text().splitlines(True)
for i in [28283,29084,46940]:lines[i-1]=lines[i-1].replace('isDemoModeState','adminUnlocked')
lines[1629]='    const-string v0, "يبدأ إرسال المحضر بعد تأكيد الممثل"\n'
s=''.join(lines)
def sub(x,y,z,start=0):
 global s
 i=s.index(x,start);j=s.index(y,i);s=s[:i]+z+s[j:]
i=s.index('    .line 2108\n',s.index('    .line 2107\n'))
s=s[:i]+'''    iget-object v0, p0, Lcom/example/associatechDirectorate/MainActivity;->activeGrantSessionIdState:Landroidx/compose/runtime/MutableState;
    invoke-interface {v0}, Landroidx/compose/runtime/MutableState;->getValue()Ljava/lang/Object;
    move-result-object v0
    check-cast v0, Ljava/lang/String;
    const-string v1, "RS-"
    invoke-virtual {v0, v1}, Ljava/lang/String;->startsWith(Ljava/lang/String;)Z
    move-result v0
    if-eqz v0, :cond_1
'''+s[i:]
sub('    .line 2110\n','    .line 2114\n','''    iget-object v0, p0, Lcom/example/associatechDirectorate/MainActivity;->isDemoModeState:Landroidx/compose/runtime/MutableState;
    sget-object v1, Ljava/lang/Boolean;->FALSE:Ljava/lang/Boolean;
    invoke-interface {v0, v1}, Landroidx/compose/runtime/MutableState;->setValue(Ljava/lang/Object;)V
''',i)
sub('    iget-object v0, v1, Lcom/example/associatechDirectorate/MainActivity;->approvedRepCodeState:', '    .line 2980\n','''    invoke-static {v6}, Ldz/pilot/Finish;->normalize(Ljava/lang/String;)Ljava/lang/String;
    move-result-object v6
    invoke-virtual {v6}, Ljava/lang/String;->isEmpty()Z
    move-result v0
    if-nez v0, :cond_5
    goto :cond_1
''',s.index('.local v6, "repCodeInput"'))
s=s.replace('    if-nez v0, :cond_5\n    goto :cond_1','    if-eqz v0, :cond_1\n    goto/16 :cond_5')
sub('    .line 877\n    :cond_0','    .line 893\n    :cond_1','''    :cond_0
    const/4 v3, 0x0
    const/4 v4, 0x1
''')
i=s.index('    .local v2, "sessionId":',s.index('    .line 893\n    :cond_1'))
sub('    iget-object v5, v0, Lcom/example/associatechDirectorate/MainActivity;->isDemoModeState:', '    move-object v5, v2','',i)
sub('    .line 1019\n','    const-string v5, "demoMode"','''    iget-object v4, v0, Lcom/example/associatechDirectorate/MainActivity;->adminUnlocked:Landroidx/compose/runtime/MutableState;
    invoke-interface {v4}, Landroidx/compose/runtime/MutableState;->getValue()Ljava/lang/Object;
    move-result-object v4
    const-string v5, "assistedEntry"
    invoke-virtual {v1, v5, v4}, Lorg/json/JSONObject;->put(Ljava/lang/String;Ljava/lang/Object;)Lorg/json/JSONObject;
    const/4 v4, 0x0
''',i)
k='    invoke-super {p0}, Landroidx/activity/ComponentActivity;->onResume()V'
s=s.replace(k,k+'\n    invoke-static {p0}, Ldz/pilot/Finish;->watch(Landroid/app/Activity;)V')
k='    .line 489\n    :cond_0'
s=s.replace(k,k+'''
    invoke-static {}, Ldz/pilot/Finish;->blocked()Z
    move-result v0
    if-eqz v0, :saveDraft
    return-void
    :saveDraft''')
(a/'MainActivity.smali').write_text(s)
s=(a/'MainActivity$submitFinalReportAndWipeSession$10.smali').read_text()
sub('    .line 1029\n    :cond_1','    .line 1024\n    :goto_1','''    :cond_1
    goto :cond_2
''')
sub('    invoke-static {v0}, Lcom/example/associatechDirectorate/MainActivity;->access$wipeAllSessionDataAndLogout','    .line 1031','''    invoke-static {v0}, Ldz/pilot/Finish;->pending(Landroid/app/Activity;)V
''')
sub('    const-string v2, "', '    invoke-static {v0, v2}', '    const-string v2, "المحضر محفوظ بانتظار تأكيد الاستلام"\n',s.index('    .line 1032'))
(a/'MainActivity$submitFinalReportAndWipeSession$10.smali').write_text(s)
p=a/'MainActivity$Layer4ClosureContent$1$1$11$1$1.smali'
s=p.read_text()
if '    new-instance v4, Ljava/lang/StringBuilder;' in s:
 sub('    new-instance v4, Ljava/lang/StringBuilder;', '    :try_end_2','''    invoke-static {v1, v2}, Ldz/pilot/Finish;->problem(Landroid/app/Activity;Ljava/lang/String;)V
''',s.index('    :goto_2'))
 p.write_text(s)
p=a/'MainActivity.smali'
s=p.read_text()
k='.method private final saveSessionData()V\n    .locals 10'
s=s.replace(k,k+'''
    invoke-static {}, Ldz/pilot/Finish;->blocked()Z
    move-result v0
    if-eqz v0, :normalSave
    return-void
    :normalSave''')
k='    invoke-super {p0}, Landroidx/activity/ComponentActivity;->onDestroy()V'
s=s.replace(k,k+'\n    invoke-static {p0}, Ldz/pilot/Finish;->destroy(Landroid/app/Activity;)V')
p.write_text(s)
