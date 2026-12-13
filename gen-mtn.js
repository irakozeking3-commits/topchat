const subKey = 'e7f080292d924a73aff4176aa8433337';
const callbackHost = 'topchat-nu.vercel.app';
const base = ['https:/', 'https://mtn.com'].join('/');
const apiUser = crypto.randomUUID();

(async () => {
  const res1 = await fetch(`${base}/v1_0/apiuser`, {
    method: 'POST',
    headers: {
      'X-Reference-Id': apiUser,
      'Ocp-Apim-Subscription-Key': subKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ providerCallbackHost: callbackHost })
  });

  if (res1.status !== 201) {
    throw new Error(`User error: ${res1.status} ${await res1.text()}`);
  }

  const res2 = await fetch(`${base}/v1_0/apiuser/${apiUser}/apikey`, {
    method: 'POST',
    headers: { 'Ocp-Apim-Subscription-Key': subKey }
  });

  if (!res2.ok) {
    throw new Error(`Key error: ${res2.status} ${await res2.text()}`);
  }

  const data = await res2.json();

  console.log('\nCopy these lines into your .env file:\n');
  console.log(`MTN_SUBSCRIPTION_KEY=${subKey}`);
  console.log(`MTN_API_USER=${apiUser}`);
  console.log(`MTN_API_KEY=${data.apiKey}`);
  console.log(`MTN_BASE_URL=${base}`);
  console.log('MTN_TARGET_ENV=sandbox');
  console.log('MTN_CURRENCY=EUR\n');
})();
