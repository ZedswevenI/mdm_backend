// Stand-in for the student system, with dummy data only.
import http from 'http';

const BATCHES = [
  { batchId: 'dev-batch-a', batchName: 'Class A', batchCode: 'A' },
  { batchId: 'dev-batch-b', batchName: 'Class B', batchCode: 'B' }
];
const students = Array.from({ length: 20 }, (_, i) => ({
  admissionNo: `DEV${String(i + 1).padStart(3, '0')}`,
  name: `Test Student ${i + 1}`,
  email: `student${i + 1}@dev.local`,
  phone: null,
  status: 'ACTIVE',
  isTabletBlocked: false,
  batch: BATCHES[i % 2]
}));

http
  .createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const reply = (status, json) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(json));
      };
      if (req.url === '/ext/student/list') return reply(200, { success: true, data: students.map((s) => s.admissionNo) });
      if (req.url === '/ext/student/profile') {
        let admissionNo;
        try {
          ({ admissionNo } = JSON.parse(body));
        } catch {
          return reply(400, { success: false, message: 'Bad request' });
        }
        const student = students.find((s) => s.admissionNo === admissionNo);
        return reply(200, student ? { success: true, data: student } : { success: false, message: 'Not found' });
      }
      reply(404, { success: false, message: 'Unknown path' });
    });
  })
  .listen(4010, '127.0.0.1', () => console.log('Fake IMS on http://127.0.0.1:4010 (20 dummy students)'));
