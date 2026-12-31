// Stops a build that could not work, before it uses up its place in the queue. Runs on Expo's
// machine at the start of every build, and here with `npm run check-build`.
const { existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');

// Both ways to run it start in the project's folder.
const root = process.cwd();
const read = (name) => JSON.parse(readFileSync(join(root, name), 'utf8'));
const problems = [];

const { expo } = read('app.json');
const file = 'google-services.json';
if (!existsSync(join(root, file))) {
  problems.push(`${file} is missing. It belongs next to app.json, in the repo. See docs/nudges.md, section 10.`);
} else {
  try {
    const { client } = read(file);
    const packages = client.map(({ client_info }) => client_info.android_client_info.package_name);
    if (!packages.includes(expo.android.package)) {
      problems.push(`${file} is for ${packages.join(', ')}, not for ${expo.android.package}.`);
    }
  } catch {
    problems.push(`${file} is not the file Firebase gives for an Android app.`);
  }
}

if (expo.android.googleServicesFile !== `./${file}`) {
  problems.push(`app.json needs android.googleServicesFile to be ./${file}`);
}

const id = expo.extra?.eas?.projectId;
if (!id) problems.push('app.json has no extra.eas.projectId, the ID of the project on expo.dev.');
else if (expo.updates?.url !== `https://u.expo.dev/${id}`) {
  problems.push(`app.json needs updates.url to be https://u.expo.dev/${id}`);
}

if (process.env.EAS_BUILD) {
  for (const name of ['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY']) {
    if (!process.env[name]) {
      problems.push(`${name} is missing on expo.dev: Project settings, Environment variables, preview.`);
    }
  }
}

if (problems.length > 0) {
  console.error(`\nThis build cannot work yet:\n${problems.map((problem) => `- ${problem}`).join('\n')}\n`);
  process.exit(1);
}
console.log('Ready to build.');
