import dz.associatech.receipts.BallotReceipts;
import java.util.*;
class TestReceipts {
    public static void main(String[] args) throws Exception {
        BallotReceipts r=new BallotReceipts("RS-TEST","demo");
        Map<String,Object> v=new LinkedHashMap<>();
        v.put("A-1","yes");v.put("A-2","no");v.put("A-3-R1",Arrays.asList("E1","E2"));
        String code=r.onBallotConfirmed("M-1",v.keySet(),v);
        assert code.matches("VT-([A-F0-9]{4}-){3}[A-F0-9]{4}");
        try{r.onBallotConfirmed("M-1",v.keySet(),v);throw new AssertionError();}catch(IllegalStateException expected){}
        assert !r.sendPending("M-1",p->false);
        r.addRunoff(code,"A-3-R2",Arrays.asList("E2"));
        assert r.voteCodesSheet().size()==1;
        assert !r.voteCodesSheet().toString().contains("M-1");
        assert ((Map<?,?>)r.voteCodesSheet().get(0).get("choices")).size()==4;
        boolean[] wiped={false,false};
        r.finishVoting(()->wiped[0]=true);
        assert wiped[0];
        try{r.finishSession(false,()->wiped[1]=true);throw new AssertionError();}catch(IllegalStateException expected){}
        assert !wiped[1];
        assert r.sendPending("M-1",p->code.equals(p.get("voteCode")) && !p.containsKey("choices") && p.size()==5);
        assert !r.sendPending("M-1",p->{throw new AssertionError();});
        r.finishSession(true,()->wiped[1]=true);
        assert wiped[1] && r.voteCodesSheet().isEmpty() && r.pendingMembers().isEmpty();
        BallotReceipts failed=new BallotReceipts("RS-TEST-2","registered");
        failed.onBallotConfirmed("M-1",v.keySet(),v);
        assert !failed.sendPending("M-1",p->false);
        failed.finishVoting(()->{});
        int unsent=failed.finishSession(true,()->{});
        assert unsent==1 && failed.voteCodesSheet().isEmpty() && failed.pendingMembers().isEmpty();
        System.out.println("PASS: whole ballot, runoff, duplicate, offline retry, session cleanup callbacks");
    }
}
