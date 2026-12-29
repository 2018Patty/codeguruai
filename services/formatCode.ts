
import { Topic } from '../types';

const TOPIC_PARSER: Record<Topic, string> = {
  [Topic.HTML]: 'html',
  [Topic.CSS]: 'css',
  [Topic.JAVASCRIPT]: 'babel',
  [Topic.REACT]: 'babel',
};

export const formatCode = async (code: string, topic: Topic): Promise<string> => {
  if (!code || !code.trim()) return code;
  const parser = TOPIC_PARSER[topic];
  if (!parser) return code;

  try {
    // Loaded on demand: Prettier's standalone build + parsers are heavy and only
    // needed right after a challenge is generated, not on initial page load.
    const [prettier, babelPlugin, estreePlugin, htmlPlugin, postcssPlugin] = await Promise.all([
      import('prettier/standalone'),
      import('prettier/plugins/babel'),
      import('prettier/plugins/estree'),
      import('prettier/plugins/html'),
      import('prettier/plugins/postcss'),
    ]);

    const formatted = await prettier.format(code, {
      parser,
      plugins: [babelPlugin.default, estreePlugin.default, htmlPlugin.default, postcssPlugin.default],
      semi: true,
      singleQuote: true,
      tabWidth: 2,
      printWidth: 80,
    });
    return formatted;
  } catch (error) {
    console.warn('Failed to format initial code, using original:', error);
    return code;
  }
};
