// Dispara o deploy.yml (funciona em qualquer SO, sem curl/bash).
const res = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/actions/workflows/deploy.yml/dispatches`, {
  method: 'POST',
  headers: {
    'Accept': 'application/vnd.github.v3+json',
    'Authorization': `Bearer ${process.env.GITHUB_TOKEN}`,
    'User-Agent': 'BitRaiden-Repost-Bot'
  },
  body: JSON.stringify({ ref: 'master' })
});
console.log('deploy dispatch:', res.status);
if (!res.ok) process.exit(1);
