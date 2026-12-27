#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const rawTag = process.argv[2];
if (!rawTag) {
    console.error('Usage: node scripts/set-fork-version.mjs <tag-or-version>');
    process.exit(1);
}

const version = rawTag.trim().replace(/^v/i, '');
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    console.error(`Invalid version/tag: ${rawTag}`);
    process.exit(1);
}

const root = process.cwd();
const packageJsonPath = path.join(root, 'package.json');
const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
packageJson.version = version;
fs.writeFileSync(packageJsonPath, `${JSON.stringify(packageJson, null, 2)}\n`);

const managerInformationPath = path.join(root, 'src', '_managerinf', 'ManagerInformation.ts');
if (fs.existsSync(managerInformationPath)) {
    const content = fs.readFileSync(managerInformationPath, 'utf8');
    const updated = content.replace(
        /new VersionNumber\('[^']*'\)/,
        `new VersionNumber('${version}')`,
    );
    if (updated !== content) {
        fs.writeFileSync(managerInformationPath, updated);
    }
}

console.log(`Fork version set to ${version}`);
