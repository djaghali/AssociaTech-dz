const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

let seq = 0;
const window = {
  AT_PERMS: { getSettings: () => ({}) },
  AT_UTILS: {
    uid: prefix => `${prefix}-${++seq}`,
    today: () => '2026-12-26',
    nowStr: () => '2026-12-26 12:00:00'
  },
  state: { dossiers: [] }
};
const ctx = vm.createContext({ window, Date, JSON, console });
vm.runInContext(fs.readFileSync('js/state.js', 'utf8'), ctx);
const S = window.AT_STATE;

// 1. Name normalization & title parsers
assert.equal(S.normalizeMemberName('  أحمد   بن  صالح  '), 'احمد بن صالح');
assert.equal(S.normalizeMemberName('فاطمة الزهراء'), 'فاطمه الزهراء');
assert.equal(S.parseResignationTitle('قبول الاستقالات'), '');
assert.equal(S.parseResignationTitle('[إلزامي] قبول استقالة أحمد بن صالح'), 'أحمد بن صالح');
assert.equal(S.parseMembershipRequestTitle('قبول انخراط أعضاء جدد'), '');
assert.equal(S.parseMembershipRequestTitle('قبول الانخراطات'), '');
assert.equal(S.parseMembershipRequestTitle('قبول انخراط كريم بوزيد'), 'كريم بوزيد');

// 2. NIN-first matching for resignations (even when card name is in French/Latin) & biometric auto-registration
const assoc = {
  id: 'ASS-1',
  name: 'نادي الأمل',
  members: [
    { mailId: 'MEM-1', ninTag: 'TAG-1', name: 'AHMED BEN SALAH', category: 'GENERAL', paid: true },
    { mailId: 'MEM-2', ninTag: 'TAG-2', name: 'SAMIR KACEMI', category: 'EXECUTIVE', paid: true }
  ],
  membershipApplications: [
    {
      id: 'APP-BIO-1',
      name: 'KARIM BOUZID',
      nin: '199xxxxxxxx123',
      ninTag: 'TAG-BIO-1',
      identityBox: { v: 2, mode: 'FULL', salt: 's', iv: 'i', data: 'd' },
      labelBox: { iv: 'i2', data: 'd2' },
      email: 'karim@example.dz',
      requestFileId: 'FILE-REQ-1',
      submittedAt: '2026-12-20',
      status: 'PENDING_GA'
    },
    {
      id: 'APP-BIO-2',
      name: 'YACINE MERABET',
      nin: '198xxxxxxxx456',
      ninTag: 'TAG-BIO-2',
      identityBox: { v: 2, mode: 'FULL', salt: 's', iv: 'i', data: 'd' },
      labelBox: { iv: 'i2', data: 'd2' },
      requestFileId: 'FILE-REQ-2',
      submittedAt: '2026-12-21',
      status: 'PENDING_GA'
    }
  ]
};
const dossier = {
  id: 'DOS-1',
  assocId: 'ASS-1',
  status: 'ARCHIVED',
  members: assoc.members.map(m => ({ ...m })),
  resignationRequests: [{ mailId: '', ninTag: 'TAG-1', name: 'أحمد بن صالح', position: 'عضو' }],
  membershipApplicants: [
    { applicationId: 'APP-BIO-1', ninTag: 'TAG-BIO-1', name: 'كريم بوزيد', normalizedName: S.normalizeMemberName('كريم بوزيد') },
    { applicationId: 'APP-BIO-2', ninTag: 'TAG-BIO-2', name: 'ياسين مرابط', normalizedName: S.normalizeMemberName('ياسين مرابط') },
    { name: 'رضا بلعيد', normalizedName: S.normalizeMemberName('رضا بلعيد') } // name-only legacy/manual item
  ]
};
const newerDossier = {
  id: 'DOS-2',
  assocId: 'ASS-1',
  status: 'PENDING',
  members: assoc.members.map(m => ({ ...m }))
};
window.state = { dossiers: [dossier, newerDossier] };

const report = {
  id: 'PV-1',
  assocId: 'ASS-1',
  dossierId: 'DOS-1',
  documentKind: 'PV',
  attendanceSheet: dossier.members.map(m => ({ ...m, signed: true })),
  voteItems: [
    { title: 'قبول استقالة أحمد بن صالح', yes: 8, no: 1, abstain: 0 },
    { title: 'قبول استقالة سمير قاسمي', yes: 2, no: 7, abstain: 0 }, // rejected
    { title: 'قبول انخراط كريم بوزيد', yes: 9, no: 0, abstain: 0 },
    { title: 'قبول انخراط ياسين مرابط', yes: 3, no: 6, abstain: 0 }, // rejected
    { title: 'قبول انخراط رضا بلعيد', yes: 8, no: 1, abstain: 0 }
  ]
};

const result = S.applyAccreditedMemberDecisions(assoc, dossier, report, '2026-12-26', 'INS-16-001');
assert.equal(result.resigned.length, 1);
assert.equal(result.resigned[0].ninTag, 'TAG-1');
assert.equal(result.autoRegistered.length, 1);
assert.equal(result.autoRegistered[0].id, 'APP-BIO-1');
assert.equal(result.rejectedApplicants.length, 1);
assert.equal(result.rejectedApplicants[0].id, 'APP-BIO-2');
assert.equal(result.approvedApplicants.length, 1);
assert.equal(result.approvedApplicants[0].name, 'رضا بلعيد');

// Resigned member (French name, matched by ninTag) removed; approved biometric applicant auto-registered
assert.equal(assoc.members.length, 2); // MEM-2 + auto-registered APP-BIO-1
assert.ok(assoc.members.some(m => m.ninTag === 'TAG-2'));
assert.ok(assoc.members.some(m => m.ninTag === 'TAG-BIO-1' && m.membershipApprovedByGA && m.requestFileId === 'FILE-REQ-1'));
assert.equal(dossier.members.length, 2);
assert.equal(newerDossier.members.length, 2);
assert.equal(assoc.membershipApplications[0].status, 'REGISTERED');
assert.equal(assoc.membershipApplications[1].status, 'REJECTED');
// Historical attendanceSheet preserved
assert.equal(report.attendanceSheet.length, 2);

// Idempotency check
const repeat = S.applyAccreditedMemberDecisions(assoc, dossier, report, '2026-12-26', 'INS-16-001');
assert.equal(repeat.autoRegistered.length, 0);
assert.equal(repeat.approvedApplicants.length, 0);
assert.equal(assoc.members.length, 2);

// NO_QUORUM does nothing
const nq = S.applyAccreditedMemberDecisions(assoc, dossier, { ...report, id: 'PV-NQ', documentKind: 'NO_QUORUM' }, '2026-12-26', 'INS-16-002');
assert.equal(nq.resigned.length, 0);
assert.equal(nq.autoRegistered.length, 0);
assert.equal(nq.approvedApplicants.length, 0);

// 3. NIN-first matching on reserve approvedApplicants (even if name differs in French vs Arabic)
assoc.approvedApplicants.push({
  id: 'APP-NIN-1',
  name: 'OMAR HADJ',
  normalizedName: S.normalizeMemberName('OMAR HADJ'),
  ninTag: 'TAG-OMAR',
  visa: 'INS-16-009',
  status: 'PENDING'
});
const ninMatch = S.matchApprovedApplicant(assoc, 'عمر حاج', 'TAG-OMAR');
assert.ok(ninMatch);
assert.equal(ninMatch.id, 'APP-NIN-1');
ninMatch.status = 'REGISTERED';
assert.equal(S.matchApprovedApplicant(assoc, 'عمر حاج', 'TAG-OMAR'), null);

// Fallback to Arabic name when no ninTag on reserve entry
const nameMatch = S.matchApprovedApplicant(assoc, '  رضا   بليعيد ');
assert.equal(nameMatch, null);
const exactNameMatch = S.matchApprovedApplicant(assoc, '  رضا   بلعيد ');
assert.ok(exactNameMatch);
assert.equal(exactNameMatch.visa, 'INS-16-001');

console.log('PASS: NIN-first resignations, biometric reserve applications, auto-registration, and NIN/name matching');
