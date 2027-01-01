export type ProviderSettings = {
  name: string;
  connection_type: 'openai_compatible';
  network: 'local' | 'remote';
  base_url: string;
  auth: 'none' | 'api_key';
  text_model: string;
  text_image_input: boolean;
  generation_model: string;
  editing_model: string;
  enabled: boolean;
};

export type Verification = Partial<
  Record<
    'text_output' | 'text_with_image_input' | 'image_generation' | 'image_editing',
    'supported' | 'unsupported' | 'unknown'
  >
>;

export type CustomProvider = ProviderSettings & {
  id: string;
  endpoint_label: string;
  has_key: boolean;
  verification?: Verification;
};

// The key is only ever sent to the backend; responses never include it.
export type ProviderPayload = ProviderSettings & {api_key?: string; remove_api_key?: boolean};

export type ProviderList = {
  management: {enabled: boolean; reason: string | null};
  csrf_token?: string;
  providers: CustomProvider[];
};

export type ConnectionCheck = {
  models: string[];
  missing_models: string[];
  verification: Verification;
};

export function providerSettings(provider: CustomProvider | null): ProviderSettings {
  return {
    name: provider?.name ?? '',
    connection_type: 'openai_compatible',
    network: provider?.network ?? 'local',
    base_url: provider?.base_url ?? '',
    auth: provider?.auth ?? 'none',
    text_model: provider?.text_model ?? '',
    text_image_input: provider?.text_image_input ?? false,
    generation_model: provider?.generation_model ?? '',
    editing_model: provider?.editing_model ?? '',
    enabled: provider?.enabled ?? true,
  };
}
