const fs = require('fs');
const path = require('path');

['part1.sh', 'part2.sh'].forEach(file => {
  const text = fs.readFileSync(file, 'utf8');
  const regex = /cat << ['"]?EOF['"]? > ([^\n]+)\n([\s\S]*?)\nEOF/g;
  for (const match of text.matchAll(regex)) {
    const filePath = match[1].trim();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, match[2]);
    console.log('Создан:', filePath);
  }
});
