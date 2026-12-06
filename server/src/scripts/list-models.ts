import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const apiKey = process.env.GEMINI_API_KEY;

async function listGeminiModels() {
  console.log('Listing available Gemini models with API key...');
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
  const data: any = await res.json();
  if (data.models) {
    console.log('Available models:');
    const embedModels = data.models.filter((m: any) =>
      m.supportedGenerationMethods?.includes('embedContent')
    );
    console.log('Embedding models:');
    embedModels.forEach((m: any) => console.log(`- ${m.name} (${m.displayName})`));

    console.log('\nChat/Generation models:');
    const chatModels = data.models.filter((m: any) =>
      m.supportedGenerationMethods?.includes('generateContent')
    );
    chatModels.forEach((m: any) => console.log(`- ${m.name}`));
  } else {
    console.error('Error response:', data);
  }
}

listGeminiModels();
