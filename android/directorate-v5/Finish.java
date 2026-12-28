package dz.pilot;
import android.app.*;
import android.content.*;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.widget.Toast;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import java.security.MessageDigest;
import org.json.JSONObject;
public final class Finish {
 private static final ScheduledExecutorService thread=Executors.newSingleThreadScheduledExecutor();
 private static volatile boolean locked;
 private static AlertDialog dialog;
 private static int generation;
 private static volatile boolean completed;
 public static void destroy(Activity a){
  if(dialog!=null&&dialog.getOwnerActivity()==a){dialog.dismiss();dialog=null;}
  if(completed&&a.isFinishing()){completed=false;locked=false;}
 }
 public static String normalize(String input){
  StringBuilder out=new StringBuilder();
  for(char c:input.toCharArray()){
   if(Character.isWhitespace(c)||Character.isSpaceChar(c)||Character.getType(c)==Character.FORMAT)continue;
   int n=Character.digit(c,10);
   out.append(n>=0?(char)('0'+n):Character.getType(c)==Character.DASH_PUNCTUATION?'-':c);
  }
  String code=out.toString();
  return code.matches("(?i)REP-[0-9]{2}-[A-F0-9]{6}")?code.toUpperCase(Locale.ROOT):code;
 }
 public static void verify(JSONObject req,JSONObject r)throws Exception{
  String sid=req.getJSONObject("report").getString("sessionId");
  if(!sid.startsWith("RS-")||!Boolean.TRUE.equals(r.opt("ok"))||!Boolean.TRUE.equals(r.opt("inspectionReceived"))||
     !sid.equals(r.optString("sessionId"))||!("PV-"+sid).equals(r.optString("reportId"))||
     !"RECEIVED".equals(r.optString("reportStatus")))throw new IOException("REP_DELIVERY_PENDING");
 }
 public static boolean blocked(){return locked;}
 public static void pending(Activity a){locked=true;watch(a);}
 public static void problem(Activity a,String reason){
  String m=reason.contains("REP_ACCOUNT_INVALID")?"رفضت المنصة كود الممثل. أدخل كود الحساب الذي بدأت به الجلسة.":
    reason.contains("Required value was null")?"لم يتم العثور على صلاحية الجلسة على هذا الجهاز.":"لم تؤكد المنصة الإنهاء. تحقق من الاتصال وحاول مجددًا.";
  new AlertDialog.Builder(a).setTitle("الجلسة ما زالت مفتوحة").setMessage(m)
   .setPositiveButton("العودة",null).setNegativeButton("خروج مؤقت",(d,w)->a.moveTaskToBack(true)).show();
 }
 private static void retry(Activity a){
  try{
   Object c=Class.forName("com.example.associatechDirectorate.worker.SyncWorker").getField("Companion").get(null);
   c.getClass().getMethod("scheduleImmediate",Context.class).invoke(c,a);
   Toast.makeText(a,"تم طلب المزامنة",Toast.LENGTH_SHORT).show();
  }catch(Exception e){Toast.makeText(a,"تعذر بدء الإرسال",Toast.LENGTH_SHORT).show();}
 }
 public static void watch(Activity a){
  int id=++generation;
  if(dialog!=null&&dialog.getOwnerActivity()!=a){dialog.dismiss();dialog=null;}
  poll(a,id);
 }
 private static void poll(Activity a,int id){
  thread.execute(()->{
   String state;
   try{state=completed?"DONE":inspect(a);if(state.equals("DONE"))completed=true;}catch(Exception e){state="UNKNOWN";}
   final String status=state;
   a.runOnUiThread(()->{
    if(a.isDestroyed()||a.isFinishing()||id!=generation)return;
    if(status.isEmpty()&&!locked)return;
    locked=true;
    if(status.equals("DONE")){
     if(dialog!=null)dialog.dismiss();
     dialog=null;
     Toast.makeText(a,"وصل المحضر إلى سجل المفتشية. تم مسح بيانات الجلسة.",Toast.LENGTH_LONG).show();
     a.finishAndRemoveTask();
     return;
    }
    if(dialog==null){
     dialog=new AlertDialog.Builder(a).setTitle("متابعة إرسال المحضر").setMessage("جار التحقق")
      .setCancelable(false).setPositiveButton("إعادة المحاولة",null).setNegativeButton("خروج مؤقت",null).create();
     dialog.setOwnerActivity(a);dialog.show();
     dialog.getButton(-1).setOnClickListener(v->retry(a));
     dialog.getButton(-2).setOnClickListener(v->a.moveTaskToBack(true));
    }
    dialog.setMessage((status.equals("FAILED")?"تعذر الإرسال. تحقق من الاتصال.":status.equals("CONFLICT")?"تعارض في بيانات المحضر. يلزم مراجعة المفتشية.":status.equals("UNKNOWN")?"تعذر التحقق من التخزين المحلي.":status.equals("SYNCED")?"تم استلام المحضر. جار التحقق من المرفقات.":"بانتظار تأكيد استلام المحضر من المنصة.")+"\nالخروج المؤقت لا يحذف بيانات الجلسة.");
    thread.schedule(()->a.runOnUiThread(()->{if(id==generation&&!a.isDestroyed())poll(a,id);}),3,TimeUnit.SECONDS);
   });
  });
 }
 private static boolean any(SQLiteDatabase db,String sql,String sid){
  try(Cursor c=db.rawQuery(sql,new String[]{sid})){return c.moveToFirst();}
 }
 private static String inspect(Context a)throws Exception{
  File file=a.getDatabasePath("associatech_directorate.db");
  if(!file.exists())return "";
  try(SQLiteDatabase db=SQLiteDatabase.openDatabase(file.getPath(),null,SQLiteDatabase.OPEN_READWRITE|SQLiteDatabase.ENABLE_WRITE_AHEAD_LOGGING)){
   db.beginTransactionNonExclusive();
   try{
    String sid,status;
    try(Cursor c=db.rawQuery("SELECT sessionId,status FROM sync_operations WHERE type='REPORT' ORDER BY createdAt LIMIT 1",null)){
     if(!c.moveToFirst())return "";
     sid=c.getString(0);status=c.getString(1);
    }
    if(!"SYNCED".equals(status))return status;
    if(!sid.matches("RS-[A-Fa-f0-9]{32}"))return "UNKNOWN";
    if(any(db,"SELECT 1 FROM sync_operations WHERE sessionId=? AND type IN ('ATTACHMENT','REPORT') AND status!='SYNCED'",sid))return status;
    StringBuilder key=new StringBuilder("rep_session_grant:");
    for(byte b:MessageDigest.getInstance("SHA-256").digest(sid.getBytes("UTF-8")))key.append(String.format(Locale.ROOT,"%02x",b));
    boolean only=!any(db,"SELECT 1 FROM session_snapshots WHERE sessionId!=?",sid)&&!any(db,"SELECT 1 FROM sync_operations WHERE sessionId!=?",sid);
    if(only){
     for(String dir:new String[]{"rep_secure_blobs","rep_attachments","rep_attachments_received"}){
      File folder=new File(a.getFilesDir(),dir);
      if(!folder.exists())continue;
      File[] files=folder.listFiles();if(files==null)throw new IOException();
      for(File f:files)if(f.isFile()&&!f.delete())throw new IOException();
     }
     if(!a.getSharedPreferences("RepSessionPrefs",0).edit().clear().commit())throw new IOException();
    }
    SharedPreferences prefs=a.getSharedPreferences("receipt_v1",0);
    SharedPreferences.Editor edit=prefs.edit();
    for(Map.Entry<String,?> entry:prefs.getAll().entrySet()){
     try{if(sid.equals(new JSONObject(String.valueOf(entry.getValue())).optString("sessionId")))edit.remove(entry.getKey());}
     catch(org.json.JSONException ignored){}
    }
    if(!edit.commit())throw new IOException();
    db.delete("secure_metadata","key=?",new String[]{key.toString()});
    db.delete("session_snapshots","sessionId=?",new String[]{sid});
    db.delete("sync_operations","sessionId=?",new String[]{sid});
    db.setTransactionSuccessful();
    return "DONE";
   }finally{db.endTransaction();}
  }
 }
}
