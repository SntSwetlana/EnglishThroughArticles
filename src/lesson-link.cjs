const { createHmac, timingSafeEqual } = require('node:crypto');

const assignmentPattern = /^i_([a-z0-9][a-z0-9-]{0,31})_([A-Za-z0-9_-]{16})$/;
const studentPattern = /^[1-9]\d{0,15}$/;

function makeLessonAssignment(userId, lessonId, key = process.env.IELTS_ASSIGNMENT_KEY) {
  const secret = typeof key === 'string' ? key.trim() : '';
  if (!studentPattern.test(String(userId)) || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(lessonId) ||
      !/^[a-f0-9]{64}$/i.test(secret)) return null;
  const signature = createHmac('sha256', Buffer.from(secret, 'hex'))
    .update(JSON.stringify(['ielts-lesson-v1', String(userId), lessonId]))
    .digest().subarray(0, 12).toString('base64url');
  return 'i_' + lessonId + '_' + signature;
}

function assignedLesson(assignment, userId, key = process.env.IELTS_ASSIGNMENT_KEY) {
  const match = typeof assignment === 'string' && assignmentPattern.exec(assignment);
  if (!match) return null;
  const expected = makeLessonAssignment(userId, match[1], key);
  if (!expected) return null;
  return timingSafeEqual(Buffer.from(assignment), Buffer.from(expected)) ? match[1] : null;
}

module.exports = { makeLessonAssignment, assignedLesson };
