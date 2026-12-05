import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const isOptional = process.argv.includes('--optional');
const androidDir = path.join(rootDir, 'android');
const wrapperPath = path.join(androidDir, 'gradle', 'wrapper', 'gradle-wrapper.properties');
const gradlePropsPath = path.join(androidDir, 'gradle.properties');
const manifestPath = path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml');

if (!fs.existsSync(androidDir)) {
  if (isOptional) {
    process.exit(0);
  }
  console.error(
    'Cartella android/ non trovata. Esegui prima `npx cap add android` nella cartella locale del progetto.',
  );
  process.exit(1);
}

if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');
  if (/android:screenOrientation\s*=/.test(manifest)) {
    manifest = manifest.replace(
      /android:screenOrientation="[^"]*"/,
      'android:screenOrientation="sensorLandscape"',
    );
  } else {
    manifest = manifest.replace(
      /<activity\b([^>]*)>/,
      '<activity$1 android:screenOrientation="sensorLandscape">',
    );
  }
  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('AndroidManifest.xml aggiornato: android:screenOrientation="sensorLandscape".');
}

if (fs.existsSync(wrapperPath)) {
  let wrapperContent = fs.readFileSync(wrapperPath, 'utf8');

  wrapperContent = wrapperContent.replace(
    /^(distributionUrl=.*)-all\.zip\s*$/m,
    '$1-bin.zip',
  );

  if (/^networkTimeout=/m.test(wrapperContent)) {
    wrapperContent = wrapperContent.replace(/^networkTimeout=.*$/m, 'networkTimeout=300000');
  } else {
    wrapperContent = `${wrapperContent.trimEnd()}\nnetworkTimeout=300000\n`;
  }

  fs.writeFileSync(wrapperPath, wrapperContent, 'utf8');

  let gradleProps = fs.existsSync(gradlePropsPath)
    ? fs.readFileSync(gradlePropsPath, 'utf8')
    : '';

  const timeoutProps = [
    ['systemProp.http.connectionTimeout', '120000'],
    ['systemProp.http.socketTimeout', '120000'],
    ['systemProp.https.connectionTimeout', '120000'],
    ['systemProp.https.socketTimeout', '120000'],
  ];

  for (const [key, value] of timeoutProps) {
    const regex = new RegExp(`^${key.replace(/\./g, '\\.')}=.*$`, 'm');
    if (regex.test(gradleProps)) {
      gradleProps = gradleProps.replace(regex, `${key}=${value}`);
    } else {
      gradleProps = `${gradleProps.trimEnd()}\n${key}=${value}\n`;
    }
  }

  fs.writeFileSync(gradlePropsPath, gradleProps.trimStart(), 'utf8');

  console.log(
    'Configurazione Gradle aggiornata (-bin.zip + networkTimeout=300000). Ora esegui "Sync Project with Gradle Files" in Android Studio.',
  );
}
