/** Maps the stable error keys raised by the catalogue RPCs (FEAT-011 TSD) to user-facing text. */
const MESSAGES: Record<string, string> = {
  forbidden: 'You don’t have permission to change this in your business.',
  branch_forbidden:
    'This service is offered at a branch you don’t manage. Ask a business administrator to change it.',
  not_found: 'This item no longer exists or you can’t change it. Reload the page.',
  rate_limited: 'Too many changes in a short time. Please wait a while and try again.',
  version_conflict: 'This was changed by someone else meanwhile. Reload and try again.',
  invalid_name: 'Enter a name of the allowed length.',
  invalid_category: 'Category must be between 2 and 40 characters.',
  invalid_description: 'Description is too long (500 characters at most).',
  invalid_duration: 'Duration must be between 5 and 600 minutes, in steps of 5 minutes.',
  invalid_buffer: 'Buffers must be between 0 and 120 minutes, in steps of 5 minutes.',
  invalid_price: 'Price must be between Rs 0 and Rs 10,000,000.',
  invalid_deposit: 'The deposit can’t be more than the price.',
  invalid_input: 'Check the status and the other fields.',
  invalid_branch: 'One of the selected branches no longer exists. Reload and try again.',
  branches_required: 'Choose at least one branch that offers this service.',
  invalid_resource_type: 'Resource type must be between 2 and 40 characters.',
  invalid_capacity: 'Capacity must be between 1 and 50.',
  invalid_notes: 'Notes are too long (500 characters at most).',
  service_name_taken: 'A service with this name already exists in your business (it may be archived).',
  resource_name_taken: 'A resource with this name already exists in this branch.',
  service_limit_reached: 'Your business has reached the limit of 500 active services.',
  resource_limit_reached: 'Your business has reached the limit of 300 resources.',
  category_limit_reached: 'Your business has reached the limit of 100 service categories.',
  category_unknown: 'Only a business-wide administrator can add a new category. Choose an existing category.',
  resource_type_unknown:
    'Only a business-wide administrator can add a new resource type. Choose an existing type.',
  branch_suspended: 'This branch is suspended, so services and resources can’t be added to it.',
  resource_type_limit_reached: 'Your business has reached the limit of 50 resource types.',
};

export function catalogErrorMessage(key: string): string {
  return MESSAGES[key] ?? 'Couldn’t save the change. Please try again.';
}
