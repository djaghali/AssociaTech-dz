package dz.associatech.receipts;

import java.util.*;

/** Offline transitions for the representative app. Persist each immutable new state
 * in the same transaction as the attendance/ballot or final queued report.
 * Identifiers belong only to local participation tracking, never to ballot choices.
 */
public final class SessionVoting {
    public enum Phase { VOTING, NOTES, QUEUED }
    public final Phase phase;
    public final Set<String> eligible, voted;
    public final long closedAt;
    public final String notes;

    public SessionVoting(Phase phase, Set<String> eligible, Set<String> voted, long closedAt, String notes) {
        this.phase = Objects.requireNonNull(phase);
        this.eligible = Collections.unmodifiableSet(new HashSet<>(eligible));
        this.voted = Collections.unmodifiableSet(new HashSet<>(voted));
        this.notes = notes == null ? "" : notes.trim();
        this.closedAt = closedAt;
        boolean complete = !this.eligible.isEmpty() && this.eligible.equals(this.voted);
        if (!this.eligible.containsAll(this.voted) || this.eligible.contains(null) ||
            (phase == Phase.VOTING ? complete || closedAt != 0 : !complete || closedAt <= 0))
            throw new IllegalArgumentException("Invalid voting snapshot");
    }
    public static SessionVoting start(Set<String> eligible) {
        return new SessionVoting(Phase.VOTING, eligible, Collections.emptySet(), 0, "");
    }
    private void requireVoting() {
        if (phase != Phase.VOTING) throw new IllegalStateException("Voting closed");
    }
    // Call only for an attendee eligible on at least one open item.
    public SessionVoting admitEligible(String id) {
        requireVoting();
        Set<String> next = new HashSet<>(eligible);
        next.add(Objects.requireNonNull(id));
        return new SessionVoting(phase, next, voted, 0, "");
    }
    // After face verification and successful validation of all applicable choices.
    // Resolve ties before final closure. A runoff starts only for the remaining items.
    public SessionVoting cast(String id, long now, Set<String> runoffEligible) {
        requireVoting();
        if (!eligible.contains(id) || voted.contains(id)) throw new IllegalStateException("Ineligible or duplicate");
        Set<String> next = new HashSet<>(voted);
        next.add(id);
        if (next.equals(eligible)) {
            if (!runoffEligible.isEmpty()) {
                if (!eligible.containsAll(runoffEligible)) throw new IllegalArgumentException("Unexpected runoff voter");
                return start(runoffEligible);
            }
            return new SessionVoting(Phase.NOTES, eligible, next, now, "");
        }
        if (!runoffEligible.isEmpty()) throw new IllegalArgumentException("Incomplete round");
        return new SessionVoting(phase, eligible, next, 0, "");
    }
    public SessionVoting confirmEnd(String optionalNotes) {
        if (phase != Phase.NOTES) throw new IllegalStateException("Cannot confirm end");
        return new SessionVoting(Phase.QUEUED, eligible, voted, closedAt, optionalNotes);
    }
}
