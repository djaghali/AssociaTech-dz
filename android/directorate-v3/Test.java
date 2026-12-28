package dz.pilot;
import org.json.*;
import com.example.associatechDirectorate.data.remote.*;
public class Test {
 static void ok(boolean b){if(!b)throw new AssertionError();}
 public static void main(String[] args)throws Exception{
 BridgeTransport t=(u,b)->{
 JSONObject q=new JSONObject(b);
 ok(q.getString("repCode").equals("REP-04-ABC123")&&!q.has("deviceId")&&!q.has("wilaya")&&!q.has("nin")&&q.getString("operation").equals("checkRepCode"));
 return new BridgeHttpResponse(){public int getStatusCode(){return 200;}public String getBody(){return "{\"ok\":true,\"id\":\"mock\",\"wilaya\":\"04\"}";}};
 };
 JSONObject r=Trace.verify(t,"mock"," rep-04-abc123 ","","16").getJSONObject(0);
 ok(r.getString("wilaya").equals("04")&&r.getString("accessCode").equals("REP-04-ABC123"));
 ok(Trace.verify(t,"mock","","","04").length()==0);
 for(String op:new String[]{"listMyAssignments","reportNotHeld","startMyAssignment","submitFieldReport","sendVoteReceipt","uploadRepAttachment","confirmSessionEnd","openAdminSession"}){
 JSONObject q=new JSONObject().put("operation",op).put("deviceId","mock").put("nin","001234567890123456");
 JSONObject b=new JSONObject(Trace.prepare(q.toString()));
 ok(b.getString("nin").equals("001234567890123456")&&b.has("deviceId")==!(op.equals("listMyAssignments")||op.equals("reportNotHeld")));
 }
 System.out.println("PASS code, empty, wilaya, NIN, device scope in 8 operations");
 }
}
