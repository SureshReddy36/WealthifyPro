const { execSync } = require('child_process');
const readline = require('readline');

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: false
});

console.log('=========================================');
console.log('🚀 WEALTHIFYPRO ONE-CLICK PUBLISH UTILITY');
console.log('=========================================');
console.log('📝 Enter your update notes (patch notes) below.');
console.log('Press Ctrl+C to cancel, or type "DONE" on a new line and press Enter to publish:');
console.log('-----------------------------------------');

let messageLines = [];

rl.on('line', (line) => {
  if (line.trim() === 'DONE') {
    processUpdate();
  } else {
    messageLines.push(line);
  }
});

function processUpdate() {
  const message = messageLines.join('\n').trim();

  if (!message) {
    console.log('❌ Update cancelled: Message cannot be empty.');
    process.exit(0);
  }

  console.log('\n📦 1. Sending OTA Update to all users...');
  try {
    // Note: We use --environment to ensure non-interactive builds succeed in EAS
    console.log('Pushing to preview branch...');
    execSync(`cd frontend && npx eas update --branch preview --message "${message.replace(/"/g, '\\"')}" --environment preview`, { stdio: 'inherit' });
    console.log('Pushing to production branch...');
    execSync(`cd frontend && npx eas update --branch production --message "${message.replace(/"/g, '\\"')}" --environment production`, { stdio: 'inherit' });
    console.log('✅ OTA Update published successfully!');
  } catch (e) {
    console.log('❌ Failed to publish OTA update.');
    process.exit(1);
  }

  console.log('\n📢 2. Pushing code to GitHub...');
  try {
    // Extract the first line for the commit message
    const firstLine = message.split('\n')[0].substring(0, 40).replace(/"/g, '');
    execSync(`git add . && git commit -m "chore: publish update - ${firstLine}" && git push`, { stdio: 'inherit' });
    console.log('✅ GitHub Push successful!');
  } catch (e) {
    console.log('⚠️ GitHub push failed or no changes to push. You can ignore this if the tree is clean.');
  }

  console.log('\n🎉 ALL DONE! Your app is updated and the new version is live.');
  process.exit(0);
}
