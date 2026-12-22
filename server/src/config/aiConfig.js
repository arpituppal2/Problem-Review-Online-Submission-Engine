import dotenv from 'dotenv';
dotenv.config();

export const aiConfig = {
  get baseUrl() {
    return process.env.NVIDIA_NIM_BASE_URL || 'https://integrate.api.nvidia.com/v1';
  },
  get apiKey() {
    return process.env.NVIDIA_NIM_API_KEY || '';
  },
  get primaryModel() {
    return process.env.NVIDIA_NIM_PRIMARY_MODEL || 'nvidia/nemotron-3.5-super-vl-120b-a12b';
  },
  get fallbackModel() {
    return process.env.NVIDIA_NIM_FALLBACK_MODEL || 'z-ai/glm-5.3-flash';
  },
  get rpm() {
    return Math.max(1, Number(process.env.NVIDIA_NIM_USER_RPM || 3));
  },
  windowMs: 60 * 1000,
  maxTokens: 16384,
  temperature: 0.2,
  topP: 0.9,
};

export default aiConfig;
