import prisma from '../lib/db.js';
import {
  domainIndex,
  emailIndex,
  encryptedJsonWrite,
  publicEmailPlaceholder,
  tournamentCodeHash,
} from '../lib/security.js';
import {
  feedbackSecureData,
  problemSecureData,
  examCommentSecureData,
  examSecureData,
  testsolveOverallSecureData,
  testsolveResponseSecureData,
  userSecureData,
} from '../lib/secureRecords.js';

// INVITE_CODE is the only legacy value we may hash here — never a literal baked
// into source. A default workspace with no stored code is seeded on boot by
// ensureDefaultOrganization (which prefers an existing hash and never clobbers
// one), so leaving this null is always safe.
const codeForOrganization = (org) =>
  org.inviteCode || (org.slug === 'lamt' ? process.env.INVITE_CODE || null : null);

const main = async () => {
  const users = await prisma.user.findMany();
  for (const user of users) {
    const email = user.emailCiphertext ? null : user.email;
    const secureUser = userSecureData({
      email: email || undefined,
      firstName: user.firstNameCiphertext ? undefined : user.firstName,
      lastName: user.lastNameCiphertext ? undefined : user.lastName,
      mathExp: user.mathExpCiphertext ? undefined : user.mathExp,
    });
    const data = {
      ...secureUser,
      ...(email ? { emailHash: emailIndex(email), email: publicEmailPlaceholder(email) } : {}),
    };
    if (Object.keys(data).length) await prisma.user.update({ where: { id: user.id }, data });
  }

  const organizations = await prisma.organization.findMany();
  for (const org of organizations) {
    const domains = org.allowedEmailDomains || [];
    const code = codeForOrganization(org);
    const encryptedDomains = encryptedJsonWrite(domains);
    await prisma.organization.update({
      where: { id: org.id },
      data: {
        allowedEmailDomains: encryptedDomains.ciphertext ? [] : domains,
        allowedEmailDomainHashes: domains.map(domainIndex),
        allowedEmailDomainsCiphertext: org.allowedEmailDomainsCiphertext || encryptedDomains.ciphertext,
        tournamentCodeHash: org.tournamentCodeHash || (code ? tournamentCodeHash(code) : null),
        inviteCode: null,
      },
    });
  }

  const problems = await prisma.problem.findMany();
  for (const problem of problems) {
    const secure = problemSecureData({
      latex: problem.latexCiphertext ? undefined : problem.latex,
      solution: problem.solutionCiphertext ? undefined : problem.solution,
      answer: problem.answerCiphertext ? undefined : problem.answer,
      notes: problem.notesCiphertext ? undefined : problem.notes,
      sourceNotes: problem.sourceNotesCiphertext ? undefined : problem.sourceNotes,
    });
    if (Object.keys(secure).length === 0) continue;
    await prisma.problem.update({
      where: { id: problem.id },
      data: { ...secure, updatedAt: problem.updatedAt },
    });
  }

  const feedbacks = await prisma.feedback.findMany();
  for (const feedback of feedbacks) {
    await prisma.feedback.update({
      where: { id: feedback.id },
      data: feedbackSecureData({
        answer: feedback.answerCiphertext ? undefined : feedback.answer,
        feedback: feedback.feedbackCiphertext ? undefined : feedback.feedback,
        authorReply: feedback.authorReplyCiphertext ? undefined : feedback.authorReply,
      }),
    });
  }


  const tests = await prisma.exam.findMany();
  for (const test of tests) {
    await prisma.exam.update({
      where: { id: test.id },
      data: examSecureData({
        competition: test.competitionCiphertext ? undefined : test.competition,
        name: test.nameCiphertext ? undefined : test.name,
        description: test.descriptionCiphertext ? undefined : test.description,
        testsolvePassword: test.testsolvePasswordCiphertext ? undefined : test.testsolvePassword,
      }),
    });
  }

  const testComments = await prisma.examComment.findMany();
  for (const comment of testComments) {
    if (!comment.bodyCiphertext) {
      await prisma.examComment.update({
        where: { id: comment.id },
        data: examCommentSecureData(comment.body),
      });
    }
  }

  const problemComments = await prisma.problemComment.findMany();
  for (const comment of problemComments) {
    if (!comment.bodyCiphertext) {
      await prisma.problemComment.update({
        where: { id: comment.id },
        data: examCommentSecureData(comment.body),
      });
    }
  }

  const responses = await prisma.testsolveProblemResponse.findMany();
  for (const response of responses) {
    await prisma.testsolveProblemResponse.update({
      where: { id: response.id },
      data: testsolveResponseSecureData({
        answer: response.answerCiphertext ? undefined : response.answer,
        workArea: response.workAreaCiphertext ? undefined : response.workArea,
        comment: response.commentCiphertext ? undefined : response.comment,
      }),
    });
  }

  const overalls = await prisma.testsolveOverall.findMany();
  for (const overall of overalls) {
    await prisma.testsolveOverall.update({
      where: { id: overall.id },
      data: testsolveOverallSecureData({
        generalComments: overall.generalCommentsCiphertext ? undefined : overall.generalComments,
        difficultyNotes: overall.difficultyNotesCiphertext ? undefined : overall.difficultyNotes,
        techniqueNotes: overall.techniqueNotesCiphertext ? undefined : overall.techniqueNotes,
        reworkNotes: overall.reworkNotesCiphertext ? undefined : overall.reworkNotes,
      }),
    });
  }
};

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
