import dz.associatech.receipts.SessionVoting;
import java.util.*;
class TestSessionVoting {
    static void blocked(Runnable fn) {
        try { fn.run(); throw new AssertionError("Unexpected transition"); }
        catch(IllegalStateException expected) {}
    }
    public static void main(String[] args) {
        Set<String> none = Collections.emptySet();
        SessionVoting s = SessionVoting.start(new HashSet<>(Arrays.asList("1","2")));
        SessionVoting a = s.cast("1",1,none).admitEligible("3").cast("2",2,none);
        blocked(()->a.confirmEnd(""));
        blocked(()->a.cast("1",3,none));
        blocked(()->a.cast("4",3,none));
        SessionVoting b = a.cast("3",3,none);
        assert b.phase==SessionVoting.Phase.NOTES && b.closedAt==3;
        SessionVoting restored = new SessionVoting(b.phase,b.eligible,b.voted,b.closedAt,b.notes);
        blocked(()->restored.admitEligible("4"));
        blocked(()->restored.cast("4",4,none));
        SessionVoting q = restored.confirmEnd(null);
        assert q.phase==SessionVoting.Phase.QUEUED && q.notes.isEmpty();
        blocked(()->q.confirmEnd("again"));
        assert b.confirmEnd(" test ").notes.equals("test");
        assert a.cast("3",3,Collections.singleton("1")).phase==SessionVoting.Phase.VOTING;
        assert SessionVoting.start(none).phase==SessionVoting.Phase.VOTING;
        System.out.println("PASS: offline late arrival, last ballot, notes, confirmation, restored lock, runoff");
    }
}
