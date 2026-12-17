package dz.associatech.receipts;

import java.security.SecureRandom;
import java.util.*;

/** One instance per representative session. No biometric, raw email or credential storage.
 * The existing app supplies a successful face match, allowed agenda, and authenticated POST.
 * Use this with the application's existing atomic ballot save. Never call network code in
 * the vote transaction or on the UI thread. */
public final class BallotReceipts {
    public interface Post {
        // Merge the fields into the existing authenticated repMobile envelope.
        // Only return true when the bridge returns both ok:true and mailSent:true.
        boolean send(Map<String,String> fields) throws Exception;
    }
    private final SecureRandom random = new SecureRandom();
    private final Map<String,String> pending = new LinkedHashMap<>();
    private final Set<String> voted = new HashSet<>(), codes = new HashSet<>();
    private final Set<String> busy = new HashSet<>();
    private final List<Map<String,Object>> sheets = new ArrayList<>();
    private String session, mode;
    private boolean finished;
    public BallotReceipts(String sessionId, String receiptMode) {
        if(sessionId==null || !sessionId.startsWith("RS-") ||
           !("demo".equals(receiptMode)||"registered".equals(receiptMode)))
            throw new IllegalArgumentException("Invalid receipt scope");
        session=sessionId; mode=receiptMode;
    }
    private String generateCode() {
        String code;
        do {
            byte[] bytes=new byte[8];
            random.nextBytes(bytes);
            StringBuilder out=new StringBuilder("VT");
            for(int i=0;i<bytes.length;i++){
                if(i%2==0) out.append('-');
                out.append(String.format(Locale.ROOT,"%02X",bytes[i]&255));
            }
            code=out.toString();
        } while(!codes.add(code));
        return code;
    }
    private static Map<String,Object> copyChoices(Map<String,?> choices) {
        if(choices==null || choices.isEmpty()) throw new IllegalArgumentException("Empty ballot");
        Map<String,Object> out=new LinkedHashMap<>();
        for(Map.Entry<String,?> e:choices.entrySet()){
            String key=e.getKey(); Object value=e.getValue();
            if(key.matches("A-[1-9][0-9]*") && Arrays.asList("yes","no","abstain").contains(value)){
                out.put(key,value);
            } else if(key.matches("A-[1-9][0-9]*-R[1-9][0-9]*") && value instanceof List){
                List<String> ids=new ArrayList<>();
                for(Object id:(List<?>)value){
                    if(!(id instanceof String)||!((String)id).matches("[A-Za-z0-9_-]{1,180}")||ids.contains(id))
                        throw new IllegalArgumentException("Invalid candidate");
                    ids.add((String)id);
                }
                out.put(key,Collections.unmodifiableList(ids));
            } else throw new IllegalArgumentException("Invalid ballot field");
        }
        return Collections.unmodifiableMap(out);
    }
    /** Call once for the whole eligible ballot after the existing face recognition succeeds. */
    public synchronized String onBallotConfirmed(String matchedMemberId, Set<String> allowedKeys, Map<String,?> choices){
        if(finished || session==null || matchedMemberId==null || !matchedMemberId.matches("M-[1-9][0-9]*") ||
            voted.contains(matchedMemberId)) throw new IllegalStateException("Invalid or duplicate ballot");
        if(!choices.keySet().equals(allowedKeys)) throw new IllegalArgumentException("Incomplete or forbidden items");
        Map<String,Object> frozen=copyChoices(choices);
        String code=generateCode();
        Map<String,Object> row=new LinkedHashMap<>();
        row.put("voteCode",code);row.put("choices",frozen);
        sheets.add(Collections.unmodifiableMap(row));
        voted.add(matchedMemberId); pending.put(matchedMemberId,code);
        return code;
    }
    /** Append only a planned tie-break to the same anonymous paper, without issuing another code. */
    @SuppressWarnings("unchecked")
    public synchronized void addRunoff(String originalCode, String plannedKey, List<String> selection) {
        if(finished||!plannedKey.matches("A-[1-9][0-9]*-R([2-9]|[1-9][0-9]+)")) throw new IllegalArgumentException();
        for(int i=0;i<sheets.size();i++){
            Map<String,Object> row=sheets.get(i);
            if(!row.get("voteCode").equals(originalCode)) continue;
            Map<String,Object> old=(Map<String,Object>)row.get("choices");
            if(old.containsKey(plannedKey)) throw new IllegalStateException("Duplicate runoff");
            Map<String,Object> next=new LinkedHashMap<>(old);
            next.put(plannedKey,selection);
            Map<String,Object> update=new LinkedHashMap<>(row);
            update.put("choices",copyChoices(next));
            sheets.set(i,Collections.unmodifiableMap(update));
            return;
        }
        throw new IllegalArgumentException("Unknown ballot");
    }
    public synchronized List<Map<String,Object>> voteCodesSheet(){
        List<Map<String,Object>> out=new ArrayList<>(sheets);
        out.sort(Comparator.comparing(x->(String)x.get("voteCode")));
        return Collections.unmodifiableList(out);
    }
    public synchronized List<String> pendingMembers(){return new ArrayList<>(pending.keySet());}
    /** Retry this method only. Never repeat the face scan, vote, or report on a mail error. */
    public boolean sendPending(String member, Post bridge) throws Exception {
        Map<String,String> p=new LinkedHashMap<>();
        synchronized(this){
            if(session==null || !pending.containsKey(member) || !busy.add(member)) return false;
            p.put("operation","sendVoteReceipt");p.put("mode",mode);p.put("sessionId",session);
            p.put("memberId",member);p.put("voteCode",pending.get(member));
        }
        try{
            boolean ack=bridge.send(Collections.unmodifiableMap(p));
            if(ack) synchronized(this){pending.remove(member);}
            return ack;
        } finally {
            p.clear();
            synchronized(this){busy.remove(member);}
        }
    }
    /** On explicit voting closure, immediately release the app's session face cache. */
    public synchronized void finishVoting(Runnable eraseSessionFaces){
        finished=true;
        eraseSessionFaces.run();
    }
    /** After final report/file handoff, mail failure alone never retains member data.
     * Drain/cancel network workers first. Return only the count of unsent tickets. */
    public synchronized int finishSession(boolean reportAndFilesAcknowledged,Runnable eraseSessionFiles){
        if(!finished||!reportAndFilesAcknowledged||!busy.isEmpty())
            throw new IllegalStateException("Transfer incomplete");
        int unsent=pending.size();
        try {
            eraseSessionFiles.run();
        } finally {
            pending.clear();voted.clear();sheets.clear();codes.clear();session=null;mode=null;
        }
        return unsent;
    }
}
