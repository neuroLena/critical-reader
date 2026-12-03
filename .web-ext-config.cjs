module.exports = {
  ignoreFiles: [
    'node_modules', 'test', 'scripts', 'dist', 'icons/*.png', 'package.json', 'package-lock.json',
    'README.md', 'ROADMAP.md', 'X_API.md',
    '.web-ext-config.cjs', '.gitignore', '.env', '.env.example', 'publish.sh', 'web-ext-artifacts', '.github'
  ],
  build: { overwriteDest: true }
};
