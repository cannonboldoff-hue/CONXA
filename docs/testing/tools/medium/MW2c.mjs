// not replayed yet (there is no case to replay: it stops as BLOCKED before touching the app or Gmail)
// Medium MW2c: Gmail, find the message from one sender in a long inbox and download its attachment.
// Usage: node MW2c.mjs <cdpPort>
// Needed before this can be written: the owner names the throwaway sender. About 100 messages with subjects
// "QA-MD-..." are then sent from it to the owner's own Gmail only, one of them from the sender to be searched, with a
// small attachment. Permission to seed was given on 2026-12-17; the sender was never agreed. Nothing is sent or read here.
console.log('MW2c BLOCKED "Gmail attachment by sender" the sender of the test messages is not agreed: the owner must name it (WAITING-FOR-OWNER.md). No mail was sent or read');
process.exitCode = 2;
