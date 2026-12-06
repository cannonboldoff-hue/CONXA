D="timeout 60 node /c/Users/kiran/Desktop/Conxa/docs/testing/tools/studio_driver.mjs 62016"
$D eval "location.hash='#/chat';1" >/dev/null; sleep 4
$D eval "(()=>{const t=document.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'Create a workflow named $1 in the group Probe group. Start at $2');t.dispatchEvent(new Event('input',{bubbles:true}));return 1})()" >/dev/null; sleep 1
$D eval "(()=>{document.querySelector('button[aria-label=Send]').click();return 1})()" >/dev/null; sleep 35
$D tail 500
$D click "Create and start recording"; sleep 10; $D pages
