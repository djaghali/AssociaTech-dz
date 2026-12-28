package dz.pilot;
import org.json.*;
public class Verify{
 public static void main(String[]args)throws Exception{
 if(!Finish.normalize(" ‏rep–٠٤-abc۱۲۳ ").equals("REP-04-ABC123"))throw new AssertionError();
 JSONObject q=new JSONObject().put("report",new JSONObject().put("sessionId","RS-1"));
 JSONObject r=new JSONObject().put("sessionId","RS-1").put("reportId","PV-RS-1").put("reportStatus","RECEIVED").put("inspectionReceived",true).put("ok",true);
 Finish.verify(q,r);
 for(String k:new String[]{"sessionId","reportId","reportStatus","inspectionReceived","ok"}){
  for(Object bad:new Object[]{null,false,"other"}){
   JSONObject f=new JSONObject(r.toString()).put(k,bad);
   try{Finish.verify(q,f);throw new AssertionError(k);}catch(java.io.IOException e){}
  }
 }
 System.out.println("PASS normalize + matched ACK + 15 invalid responses");
 }
}
