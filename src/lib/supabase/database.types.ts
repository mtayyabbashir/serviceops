
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "appointment_resources": {
                  Row: {
                    "appointment_id": string,"resource_id": string,"tenant_id": string,"units": number
                  }
                  ComputedFields: never
                  Insert: {
                    "appointment_id": string,"resource_id": string,"tenant_id": string,"units"?: number
                  }
                  Update: {
                    "appointment_id"?: string,"resource_id"?: string,"tenant_id"?: string,"units"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "appointment_resources_tenant_id_appointment_id_fkey"
      columns: ["tenant_id","appointment_id"]
isOneToOne: false
      referencedRelation: "appointments"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "appointment_resources_tenant_id_resource_id_fkey"
      columns: ["tenant_id","resource_id"]
isOneToOne: false
      referencedRelation: "resources"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"appointments": {
                  Row: {
                    "branch_id": string,"created_at": string,"created_by": string | null,"customer_id": string,"ends_at": string,"id": string,"notes": string | null,"occupied_from": string,"occupied_until": string,"price_paisa": number,"service_id": string,"source": string,"staff_id": string,"starts_at": string,"status": string,"tenant_id": string,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "branch_id": string,"created_at"?: string,"created_by"?: string | null,"customer_id": string,"ends_at": string,"id"?: string,"notes"?: string | null,"occupied_from": string,"occupied_until": string,"price_paisa": number,"service_id": string,"source"?: string,"staff_id": string,"starts_at": string,"status"?: string,"tenant_id": string,"updated_at"?: string,"version"?: number
                  }
                  Update: {
                    "branch_id"?: string,"created_at"?: string,"created_by"?: string | null,"customer_id"?: string,"ends_at"?: string,"id"?: string,"notes"?: string | null,"occupied_from"?: string,"occupied_until"?: string,"price_paisa"?: number,"service_id"?: string,"source"?: string,"staff_id"?: string,"starts_at"?: string,"status"?: string,"tenant_id"?: string,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "appointments_branch_fk"
      columns: ["tenant_id","branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "appointments_customer_fk"
      columns: ["tenant_id","customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "appointments_service_fk"
      columns: ["tenant_id","service_id"]
isOneToOne: false
      referencedRelation: "services"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "appointments_staff_fk"
      columns: ["tenant_id","staff_id"]
isOneToOne: false
      referencedRelation: "staff_profiles"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "appointments_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"audit_events": {
                  Row: {
                    "action": string,"actor_type": string,"actor_user_id": string | null,"id": number,"ip": unknown,"metadata": NonNullable<Json>,"occurred_at": string,"outcome": string,"request_id": string | null,"resource_id": string | null,"resource_type": string | null,"tenant_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_type": string,"actor_user_id"?: string | null,"id"?: never,"ip"?: unknown,"metadata"?: NonNullable<Json>,"occurred_at"?: string,"outcome"?: string,"request_id"?: string | null,"resource_id"?: string | null,"resource_type"?: string | null,"tenant_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_type"?: string,"actor_user_id"?: string | null,"id"?: never,"ip"?: unknown,"metadata"?: NonNullable<Json>,"occurred_at"?: string,"outcome"?: string,"request_id"?: string | null,"resource_id"?: string | null,"resource_type"?: string | null,"tenant_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_events_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"branches": {
                  Row: {
                    "address": string | null,"city": string,"closes_at": string,"created_at": string,"id": string,"name": string,"opens_at": string,"phone": string | null,"status": string,"tenant_id": string,"time_zone": string,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "address"?: string | null,"city": string,"closes_at"?: string,"created_at"?: string,"id"?: string,"name": string,"opens_at"?: string,"phone"?: string | null,"status"?: string,"tenant_id": string,"time_zone"?: string,"updated_at"?: string,"version"?: number
                  }
                  Update: {
                    "address"?: string | null,"city"?: string,"closes_at"?: string,"created_at"?: string,"id"?: string,"name"?: string,"opens_at"?: string,"phone"?: string | null,"status"?: string,"tenant_id"?: string,"time_zone"?: string,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "branches_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"customers": {
                  Row: {
                    "anonymised_at": string | null,"archived_at": string | null,"created_at": string,"created_by": string | null,"email": string | null,"full_name": string,"id": string,"marketing_opt_in": boolean,"marketing_opt_in_at": string | null,"name_normalized": string | null,"notes": string | null,"phone_e164": string | null,"preferred_branch_id": string | null,"segment": string,"status": string,"tags": (string)[],"tenant_id": string,"updated_at": string,"updated_by": string | null,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "anonymised_at"?: string | null,"archived_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"email"?: string | null,"full_name": string,"id"?: string,"marketing_opt_in"?: boolean,"marketing_opt_in_at"?: string | null,"name_normalized"?: never,"notes"?: string | null,"phone_e164"?: string | null,"preferred_branch_id"?: string | null,"segment"?: string,"status"?: string,"tags"?: (string)[],"tenant_id": string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number
                  }
                  Update: {
                    "anonymised_at"?: string | null,"archived_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"email"?: string | null,"full_name"?: string,"id"?: string,"marketing_opt_in"?: boolean,"marketing_opt_in_at"?: string | null,"name_normalized"?: never,"notes"?: string | null,"phone_e164"?: string | null,"preferred_branch_id"?: string | null,"segment"?: string,"status"?: string,"tags"?: (string)[],"tenant_id"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "customers_preferred_branch_fk"
      columns: ["tenant_id","preferred_branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "customers_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"email_events": {
                  Row: {
                    "id": number,"message_id": string | null,"occurred_at": string | null,"payload_minimal": NonNullable<Json>,"provider_message_id": string | null,"received_at": string,"svix_id": string,"type": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: never,"message_id"?: string | null,"occurred_at"?: string | null,"payload_minimal"?: NonNullable<Json>,"provider_message_id"?: string | null,"received_at"?: string,"svix_id": string,"type": string
                  }
                  Update: {
                    "id"?: never,"message_id"?: string | null,"occurred_at"?: string | null,"payload_minimal"?: NonNullable<Json>,"provider_message_id"?: string | null,"received_at"?: string,"svix_id"?: string,"type"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "email_events_message_id_fkey"
      columns: ["message_id"]
isOneToOne: false
      referencedRelation: "email_messages"
      referencedColumns: ["id"]
    }
                  ]
                },"email_messages": {
                  Row: {
                    "attempts": number,"created_at": string,"delivered_at": string | null,"failed_at": string | null,"id": string,"idempotency_key": string,"last_attempt_at": string | null,"last_error": string | null,"locked_until": string | null,"next_attempt_at": string,"provider": string | null,"provider_message_id": string | null,"recipient_email": string,"recipient_user_id": string | null,"related_id": string | null,"related_type": string | null,"sent_at": string | null,"status": string,"status_changed_at": string,"template_version": number,"tenant_id": string | null,"type": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"created_at"?: string,"delivered_at"?: string | null,"failed_at"?: string | null,"id"?: string,"idempotency_key": string,"last_attempt_at"?: string | null,"last_error"?: string | null,"locked_until"?: string | null,"next_attempt_at"?: string,"provider"?: string | null,"provider_message_id"?: string | null,"recipient_email": string,"recipient_user_id"?: string | null,"related_id"?: string | null,"related_type"?: string | null,"sent_at"?: string | null,"status"?: string,"status_changed_at"?: string,"template_version"?: number,"tenant_id"?: string | null,"type": string,"updated_at"?: string
                  }
                  Update: {
                    "attempts"?: number,"created_at"?: string,"delivered_at"?: string | null,"failed_at"?: string | null,"id"?: string,"idempotency_key"?: string,"last_attempt_at"?: string | null,"last_error"?: string | null,"locked_until"?: string | null,"next_attempt_at"?: string,"provider"?: string | null,"provider_message_id"?: string | null,"recipient_email"?: string,"recipient_user_id"?: string | null,"related_id"?: string | null,"related_type"?: string | null,"sent_at"?: string | null,"status"?: string,"status_changed_at"?: string,"template_version"?: number,"tenant_id"?: string | null,"type"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "email_messages_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"email_suppressions": {
                  Row: {
                    "created_at": string,"email": string,"lifted_at": string | null,"lifted_by": string | null,"reason": string,"source": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"email": string,"lifted_at"?: string | null,"lifted_by"?: string | null,"reason": string,"source": string,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"email"?: string,"lifted_at"?: string | null,"lifted_by"?: string | null,"reason"?: string,"source"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"invitations": {
                  Row: {
                    "accepted_at": string | null,"accepted_by": string | null,"branch_id": string | null,"created_at": string,"email": string,"expired_at": string | null,"expires_at": string,"first_name": string | null,"id": string,"invited_by": string | null,"last_name": string | null,"last_sent_at": string,"last_sent_by": string | null,"membership_id": string | null,"personal_message": string | null,"revoked_at": string | null,"revoked_by": string | null,"role_id": string,"send_count": number,"status": string,"tenant_id": string,"token_hash": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"branch_id"?: string | null,"created_at"?: string,"email": string,"expired_at"?: string | null,"expires_at": string,"first_name"?: string | null,"id"?: string,"invited_by"?: string | null,"last_name"?: string | null,"last_sent_at"?: string,"last_sent_by"?: string | null,"membership_id"?: string | null,"personal_message"?: string | null,"revoked_at"?: string | null,"revoked_by"?: string | null,"role_id": string,"send_count"?: number,"status"?: string,"tenant_id": string,"token_hash": string,"updated_at"?: string
                  }
                  Update: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"branch_id"?: string | null,"created_at"?: string,"email"?: string,"expired_at"?: string | null,"expires_at"?: string,"first_name"?: string | null,"id"?: string,"invited_by"?: string | null,"last_name"?: string | null,"last_sent_at"?: string,"last_sent_by"?: string | null,"membership_id"?: string | null,"personal_message"?: string | null,"revoked_at"?: string | null,"revoked_by"?: string | null,"role_id"?: string,"send_count"?: number,"status"?: string,"tenant_id"?: string,"token_hash"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "invitations_branch_fk"
      columns: ["tenant_id","branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "invitations_membership_id_fkey"
      columns: ["membership_id"]
isOneToOne: false
      referencedRelation: "memberships"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invitations_role_id_fkey"
      columns: ["role_id"]
isOneToOne: false
      referencedRelation: "roles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "invitations_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"invoices": {
                  Row: {
                    "appointment_id": string,"branch_id": string,"created_at": string,"customer_id": string,"id": string,"paid_paisa": number,"status": string,"tenant_id": string,"total_paisa": number,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "appointment_id": string,"branch_id": string,"created_at"?: string,"customer_id": string,"id"?: string,"paid_paisa"?: number,"status"?: string,"tenant_id": string,"total_paisa": number,"updated_at"?: string,"version"?: number
                  }
                  Update: {
                    "appointment_id"?: string,"branch_id"?: string,"created_at"?: string,"customer_id"?: string,"id"?: string,"paid_paisa"?: number,"status"?: string,"tenant_id"?: string,"total_paisa"?: number,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "invoices_booking_fk"
      columns: ["tenant_id","appointment_id"]
isOneToOne: false
      referencedRelation: "appointments"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "invoices_branch_fk"
      columns: ["tenant_id","branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "invoices_customer_fk"
      columns: ["tenant_id","customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"leave_requests": {
                  Row: {
                    "cancelled_at": string | null,"cancelled_by": string | null,"created_at": string,"decided_at": string | null,"decided_by": string | null,"decision_note": string | null,"ends_on": string,"id": string,"leave_type": string,"reason": string,"requested_by": string | null,"staff_id": string,"starts_on": string,"status": string,"tenant_id": string,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "cancelled_at"?: string | null,"cancelled_by"?: string | null,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"decision_note"?: string | null,"ends_on": string,"id"?: string,"leave_type": string,"reason": string,"requested_by"?: string | null,"staff_id": string,"starts_on": string,"status"?: string,"tenant_id": string,"updated_at"?: string,"version"?: number
                  }
                  Update: {
                    "cancelled_at"?: string | null,"cancelled_by"?: string | null,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"decision_note"?: string | null,"ends_on"?: string,"id"?: string,"leave_type"?: string,"reason"?: string,"requested_by"?: string | null,"staff_id"?: string,"starts_on"?: string,"status"?: string,"tenant_id"?: string,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "leave_requests_staff_fk"
      columns: ["tenant_id","staff_id"]
isOneToOne: false
      referencedRelation: "staff_profiles"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"membership_roles": {
                  Row: {
                    "assigned_at": string,"assigned_by": string | null,"branch_id": string | null,"id": string,"membership_id": string,"role_id": string,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "assigned_at"?: string,"assigned_by"?: string | null,"branch_id"?: string | null,"id"?: string,"membership_id": string,"role_id": string,"tenant_id": string
                  }
                  Update: {
                    "assigned_at"?: string,"assigned_by"?: string | null,"branch_id"?: string | null,"id"?: string,"membership_id"?: string,"role_id"?: string,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "membership_roles_branch_fk"
      columns: ["tenant_id","branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "membership_roles_membership_fk"
      columns: ["tenant_id","membership_id"]
isOneToOne: false
      referencedRelation: "memberships"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "membership_roles_role_id_fkey"
      columns: ["role_id"]
isOneToOne: false
      referencedRelation: "roles"
      referencedColumns: ["id"]
    }
                  ]
                },"memberships": {
                  Row: {
                    "activated_at": string | null,"created_at": string,"deactivated_at": string | null,"id": string,"invitation_id": string | null,"status": string,"status_reason": string | null,"suspended_at": string | null,"tenant_id": string,"updated_at": string,"user_id": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "activated_at"?: string | null,"created_at"?: string,"deactivated_at"?: string | null,"id"?: string,"invitation_id"?: string | null,"status"?: string,"status_reason"?: string | null,"suspended_at"?: string | null,"tenant_id": string,"updated_at"?: string,"user_id": string,"version"?: number
                  }
                  Update: {
                    "activated_at"?: string | null,"created_at"?: string,"deactivated_at"?: string | null,"id"?: string,"invitation_id"?: string | null,"status"?: string,"status_reason"?: string | null,"suspended_at"?: string | null,"tenant_id"?: string,"updated_at"?: string,"user_id"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "memberships_invitation_fk"
      columns: ["invitation_id"]
isOneToOne: false
      referencedRelation: "invitations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memberships_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"payment_records": {
                  Row: {
                    "amount_paisa": number,"created_at": string,"id": string,"idempotency_key": string,"invoice_id": string,"method": string,"recorded_by": string,"reference": string | null,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_paisa": number,"created_at"?: string,"id"?: string,"idempotency_key": string,"invoice_id": string,"method": string,"recorded_by": string,"reference"?: string | null,"tenant_id": string
                  }
                  Update: {
                    "amount_paisa"?: number,"created_at"?: string,"id"?: string,"idempotency_key"?: string,"invoice_id"?: string,"method"?: string,"recorded_by"?: string,"reference"?: string | null,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "payment_records_invoice_fk"
      columns: ["tenant_id","invoice_id"]
isOneToOne: false
      referencedRelation: "invoices"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"permissions": {
                  Row: {
                    "code": string,"description": string,"is_high_privilege": boolean,"module": string,"scope_kind": string
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"description": string,"is_high_privilege"?: boolean,"module": string,"scope_kind"?: string
                  }
                  Update: {
                    "code"?: string,"description"?: string,"is_high_privilege"?: boolean,"module"?: string,"scope_kind"?: string
                  }
                  Relationships: [
                    
                  ]
                },"platform_admins": {
                  Row: {
                    "granted_at": string,"granted_by": string | null,"revoked_at": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "granted_at"?: string,"granted_by"?: string | null,"revoked_at"?: string | null,"user_id": string
                  }
                  Update: {
                    "granted_at"?: string,"granted_by"?: string | null,"revoked_at"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"portal_accounts": {
                  Row: {
                    "created_at": string,"customer_id": string,"tenant_id": string,"user_id": string,"verified_email": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"customer_id": string,"tenant_id": string,"user_id": string,"verified_email": string
                  }
                  Update: {
                    "created_at"?: string,"customer_id"?: string,"tenant_id"?: string,"user_id"?: string,"verified_email"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "portal_accounts_tenant_id_customer_id_fkey"
      columns: ["tenant_id","customer_id"]
isOneToOne: true
      referencedRelation: "customers"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "portal_accounts_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"portal_checkout_requests": {
                  Row: {
                    "amount_paisa": number,"branch_id": string,"created_at": string,"customer_id": string,"customer_reference": string,"id": string,"kind": string,"method": string,"request_id": string,"result_id": string | null,"reviewed_at": string | null,"reviewed_by": string | null,"status": string,"target_id": string,"target_version": number,"tenant_id": string,"user_id": string,"verified_reference": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_paisa": number,"branch_id": string,"created_at"?: string,"customer_id": string,"customer_reference": string,"id"?: string,"kind": string,"method": string,"request_id": string,"result_id"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"status"?: string,"target_id": string,"target_version": number,"tenant_id": string,"user_id": string,"verified_reference"?: string | null
                  }
                  Update: {
                    "amount_paisa"?: number,"branch_id"?: string,"created_at"?: string,"customer_id"?: string,"customer_reference"?: string,"id"?: string,"kind"?: string,"method"?: string,"request_id"?: string,"result_id"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"status"?: string,"target_id"?: string,"target_version"?: number,"tenant_id"?: string,"user_id"?: string,"verified_reference"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "portal_checkout_requests_tenant_id_branch_id_fkey"
      columns: ["tenant_id","branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "portal_checkout_requests_tenant_id_customer_id_fkey"
      columns: ["tenant_id","customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "portal_checkout_requests_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"portal_enrollments": {
                  Row: {
                    "created_at": string,"email": string,"tenant_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"email": string,"tenant_id": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"email"?: string,"tenant_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "portal_enrollments_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"portal_link_requests": {
                  Row: {
                    "created_at": string,"email": string,"id": string,"name": string,"phone": string,"status": string,"tenant_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"email": string,"id"?: string,"name": string,"phone": string,"status"?: string,"tenant_id": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"email"?: string,"id"?: string,"name"?: string,"phone"?: string,"status"?: string,"tenant_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "portal_link_requests_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"portal_phone_verifications": {
                  Row: {
                    "customer_id": string,"expires_at": string,"phone": string,"tenant_id": string,"user_id": string,"verification_sid": string,"verified_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "customer_id": string,"expires_at": string,"phone": string,"tenant_id": string,"user_id": string,"verification_sid": string,"verified_at"?: string | null
                  }
                  Update: {
                    "customer_id"?: string,"expires_at"?: string,"phone"?: string,"tenant_id"?: string,"user_id"?: string,"verification_sid"?: string,"verified_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "portal_phone_verifications_tenant_id_customer_id_fkey"
      columns: ["tenant_id","customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "portal_phone_verifications_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"portal_requests": {
                  Row: {
                    "payload": Json,"request_id": string,"result": string,"tenant_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "payload": Json,"request_id": string,"result": string,"tenant_id": string,"user_id": string
                  }
                  Update: {
                    "payload"?: Json,"request_id"?: string,"result"?: string,"tenant_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "portal_requests_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"portal_settings": {
                  Row: {
                    "enabled": boolean,"tenant_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "enabled"?: boolean,"tenant_id": string,"updated_at"?: string
                  }
                  Update: {
                    "enabled"?: boolean,"tenant_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "portal_settings_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: true
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "avatar_path": string | null,"created_at": string,"first_name": string | null,"id": string,"last_name": string | null,"last_seen_at": string | null,"phone": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "avatar_path"?: string | null,"created_at"?: string,"first_name"?: string | null,"id": string,"last_name"?: string | null,"last_seen_at"?: string | null,"phone"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "avatar_path"?: string | null,"created_at"?: string,"first_name"?: string | null,"id"?: string,"last_name"?: string | null,"last_seen_at"?: string | null,"phone"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"resource_types": {
                  Row: {
                    "created_at": string,"id": string,"name": string,"tenant_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"name": string,"tenant_id": string,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"name"?: string,"tenant_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "resource_types_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"resources": {
                  Row: {
                    "branch_id": string,"capacity": number,"created_at": string,"created_by": string | null,"id": string,"name": string,"notes": string | null,"resource_type_id": string,"status": string,"tenant_id": string,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "branch_id": string,"capacity"?: number,"created_at"?: string,"created_by"?: string | null,"id"?: string,"name": string,"notes"?: string | null,"resource_type_id": string,"status"?: string,"tenant_id": string,"updated_at"?: string,"version"?: number
                  }
                  Update: {
                    "branch_id"?: string,"capacity"?: number,"created_at"?: string,"created_by"?: string | null,"id"?: string,"name"?: string,"notes"?: string | null,"resource_type_id"?: string,"status"?: string,"tenant_id"?: string,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "resources_tenant_id_branch_id_fkey"
      columns: ["tenant_id","branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "resources_tenant_id_resource_type_id_fkey"
      columns: ["tenant_id","resource_type_id"]
isOneToOne: false
      referencedRelation: "resource_types"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"role_permissions": {
                  Row: {
                    "permission_code": string,"role_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "permission_code": string,"role_id": string
                  }
                  Update: {
                    "permission_code"?: string,"role_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "role_permissions_permission_code_fkey"
      columns: ["permission_code"]
isOneToOne: false
      referencedRelation: "permissions"
      referencedColumns: ["code"]
    },{
      foreignKeyName: "role_permissions_role_id_fkey"
      columns: ["role_id"]
isOneToOne: false
      referencedRelation: "roles"
      referencedColumns: ["id"]
    }
                  ]
                },"roles": {
                  Row: {
                    "created_at": string,"description": string | null,"id": string,"key": string | null,"name": string,"scope": string,"status": string,"tenant_id": string | null,"updated_at": string,"version": number,"view_mode": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"description"?: string | null,"id"?: string,"key"?: string | null,"name": string,"scope"?: string,"status"?: string,"tenant_id"?: string | null,"updated_at"?: string,"version"?: number,"view_mode"?: string
                  }
                  Update: {
                    "created_at"?: string,"description"?: string | null,"id"?: string,"key"?: string | null,"name"?: string,"scope"?: string,"status"?: string,"tenant_id"?: string | null,"updated_at"?: string,"version"?: number,"view_mode"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "roles_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"roster_exceptions": {
                  Row: {
                    "branch_id": string | null,"break_ends_at": string | null,"break_starts_at": string | null,"created_at": string,"created_by": string | null,"ends_at": string | null,"id": string,"kind": string,"note": string | null,"on_date": string,"staff_id": string,"starts_at": string | null,"tenant_id": string,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "branch_id"?: string | null,"break_ends_at"?: string | null,"break_starts_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"ends_at"?: string | null,"id"?: string,"kind": string,"note"?: string | null,"on_date": string,"staff_id": string,"starts_at"?: string | null,"tenant_id": string,"updated_at"?: string,"version"?: number
                  }
                  Update: {
                    "branch_id"?: string | null,"break_ends_at"?: string | null,"break_starts_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"ends_at"?: string | null,"id"?: string,"kind"?: string,"note"?: string | null,"on_date"?: string,"staff_id"?: string,"starts_at"?: string | null,"tenant_id"?: string,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "roster_exceptions_branch_fk"
      columns: ["tenant_id","branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "roster_exceptions_staff_fk"
      columns: ["tenant_id","staff_id"]
isOneToOne: false
      referencedRelation: "staff_profiles"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"service_branches": {
                  Row: {
                    "branch_id": string,"created_at": string,"service_id": string,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "branch_id": string,"created_at"?: string,"service_id": string,"tenant_id": string
                  }
                  Update: {
                    "branch_id"?: string,"created_at"?: string,"service_id"?: string,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "service_branches_tenant_id_branch_id_fkey"
      columns: ["tenant_id","branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "service_branches_tenant_id_service_id_fkey"
      columns: ["tenant_id","service_id"]
isOneToOne: false
      referencedRelation: "services"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"service_categories": {
                  Row: {
                    "created_at": string,"id": string,"name": string,"tenant_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"name": string,"tenant_id": string,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"name"?: string,"tenant_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "service_categories_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"service_resource_requirements": {
                  Row: {
                    "created_at": string,"quantity": number,"resource_type_id": string,"service_id": string,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"quantity"?: number,"resource_type_id": string,"service_id": string,"tenant_id": string
                  }
                  Update: {
                    "created_at"?: string,"quantity"?: number,"resource_type_id"?: string,"service_id"?: string,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "service_resource_requirements_tenant_id_resource_type_id_fkey"
      columns: ["tenant_id","resource_type_id"]
isOneToOne: false
      referencedRelation: "resource_types"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "service_resource_requirements_tenant_id_service_id_fkey"
      columns: ["tenant_id","service_id"]
isOneToOne: false
      referencedRelation: "services"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"services": {
                  Row: {
                    "buffer_after_minutes": number,"buffer_before_minutes": number,"category_id": string,"created_at": string,"created_by": string | null,"currency": string,"deposit_paisa": number | null,"description": string | null,"duration_minutes": number,"id": string,"name": string,"online_bookable": boolean,"price_paisa": number,"status": string,"tenant_id": string,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "buffer_after_minutes"?: number,"buffer_before_minutes"?: number,"category_id": string,"created_at"?: string,"created_by"?: string | null,"currency"?: string,"deposit_paisa"?: number | null,"description"?: string | null,"duration_minutes": number,"id"?: string,"name": string,"online_bookable"?: boolean,"price_paisa": number,"status"?: string,"tenant_id": string,"updated_at"?: string,"version"?: number
                  }
                  Update: {
                    "buffer_after_minutes"?: number,"buffer_before_minutes"?: number,"category_id"?: string,"created_at"?: string,"created_by"?: string | null,"currency"?: string,"deposit_paisa"?: number | null,"description"?: string | null,"duration_minutes"?: number,"id"?: string,"name"?: string,"online_bookable"?: boolean,"price_paisa"?: number,"status"?: string,"tenant_id"?: string,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "services_tenant_id_category_id_fkey"
      columns: ["tenant_id","category_id"]
isOneToOne: false
      referencedRelation: "service_categories"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "services_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"staff_branches": {
                  Row: {
                    "branch_id": string,"created_at": string,"staff_id": string,"tenant_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "branch_id": string,"created_at"?: string,"staff_id": string,"tenant_id": string
                  }
                  Update: {
                    "branch_id"?: string,"created_at"?: string,"staff_id"?: string,"tenant_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "staff_branches_branch_fk"
      columns: ["tenant_id","branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "staff_branches_staff_fk"
      columns: ["tenant_id","staff_id"]
isOneToOne: false
      referencedRelation: "staff_profiles"
      referencedColumns: ["tenant_id","id"]
    }
                  ]
                },"staff_profiles": {
                  Row: {
                    "bookable": boolean,"colour": string,"created_at": string,"display_name": string,"id": string,"membership_id": string | null,"skills": (string)[],"status": string,"tenant_id": string,"title": string | null,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "bookable"?: boolean,"colour"?: string,"created_at"?: string,"display_name": string,"id"?: string,"membership_id"?: string | null,"skills"?: (string)[],"status"?: string,"tenant_id": string,"title"?: string | null,"updated_at"?: string,"version"?: number
                  }
                  Update: {
                    "bookable"?: boolean,"colour"?: string,"created_at"?: string,"display_name"?: string,"id"?: string,"membership_id"?: string | null,"skills"?: (string)[],"status"?: string,"tenant_id"?: string,"title"?: string | null,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "staff_profiles_membership_fk"
      columns: ["tenant_id","membership_id"]
isOneToOne: true
      referencedRelation: "memberships"
      referencedColumns: ["tenant_id","id"]
    },{
      foreignKeyName: "staff_profiles_tenant_id_fkey"
      columns: ["tenant_id"]
isOneToOne: false
      referencedRelation: "tenants"
      referencedColumns: ["id"]
    }
                  ]
                },"staff_working_hours": {
                  Row: {
                    "branch_id": string,"break_ends_at": string | null,"break_starts_at": string | null,"created_at": string,"ends_at": string,"id": string,"staff_id": string,"starts_at": string,"tenant_id": string,"weekday": number
                  }
                  ComputedFields: never
                  Insert: {
                    "branch_id": string,"break_ends_at"?: string | null,"break_starts_at"?: string | null,"created_at"?: string,"ends_at": string,"id"?: string,"staff_id": string,"starts_at": string,"tenant_id": string,"weekday": number
                  }
                  Update: {
                    "branch_id"?: string,"break_ends_at"?: string | null,"break_starts_at"?: string | null,"created_at"?: string,"ends_at"?: string,"id"?: string,"staff_id"?: string,"starts_at"?: string,"tenant_id"?: string,"weekday"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "staff_working_hours_assignment_fk"
      columns: ["tenant_id","staff_id","branch_id"]
isOneToOne: false
      referencedRelation: "staff_branches"
      referencedColumns: ["tenant_id","staff_id","branch_id"]
    }
                  ]
                },"tenants": {
                  Row: {
                    "address": string | null,"contact_email": string | null,"contact_phone": string | null,"created_at": string,"created_by": string | null,"currency": string,"id": string,"industry": string,"name": string,"name_normalized": string | null,"plan": string,"settings": NonNullable<Json>,"settings_version": number,"slug": string,"status": string,"time_zone": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address"?: string | null,"contact_email"?: string | null,"contact_phone"?: string | null,"created_at"?: string,"created_by"?: string | null,"currency"?: string,"id"?: string,"industry": string,"name": string,"name_normalized"?: never,"plan"?: string,"settings"?: NonNullable<Json>,"settings_version"?: number,"slug": string,"status"?: string,"time_zone"?: string,"updated_at"?: string
                  }
                  Update: {
                    "address"?: string | null,"contact_email"?: string | null,"contact_phone"?: string | null,"created_at"?: string,"created_by"?: string | null,"currency"?: string,"id"?: string,"industry"?: string,"name"?: string,"name_normalized"?: never,"plan"?: string,"settings"?: NonNullable<Json>,"settings_version"?: number,"slug"?: string,"status"?: string,"time_zone"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "accept_invitation":
{ Args: { "p_token_hash": string,"p_user_id": string }; Returns: {
              "membership_id": string,"result": string,"tenant_slug": string
            }[]
                           },
"anonymise_customer":
{ Args: { "p_customer_id": string,"p_expected_version": number }; Returns: Json
                           },
"audit_actor_names":
{ Args: { "p_tenant_id": string,"p_user_ids"?: (string)[] }; Returns: {
              "display_name": string,"user_id": string
            }[]
                           },
"audit_events_search":
{ Args: { "p_action_prefixes"?: (string)[],"p_actor_type"?: string,"p_actor_user_id"?: string,"p_after_id"?: number,"p_before_id"?: number,"p_from"?: string,"p_limit"?: number,"p_outcome"?: string,"p_query"?: string,"p_query_actions"?: (string)[],"p_tenant_id": string,"p_to"?: string }; Returns: {
              "action": string,"actor_type": string,"actor_user_id": string,"id": number,"ip": unknown,"metadata": Json,"occurred_at": string,"outcome": string,"request_id": string,"resource_id": string,"resource_type": string
            }[]
                           },
"bootstrap_platform_admin":
{ Args: { "p_user_id": string }; Returns: undefined
                           },
"cancel_leave":
{ Args: { "p_expected_version": number,"p_leave_id": string }; Returns: {
              "cancelled_at": string | null,
"cancelled_by": string | null,
"created_at": string,
"decided_at": string | null,
"decided_by": string | null,
"decision_note": string | null,
"ends_on": string,
"id": string,
"leave_type": string,
"reason": string,
"requested_by": string | null,
"staff_id": string,
"starts_on": string,
"status": string,
"tenant_id": string,
"updated_at": string,
"version": number
            }
                          SetofOptions: {
        from: "*"
        to: "leave_requests"
        isOneToOne: true
        isSetofReturn: false
      } },
"change_appointment_status":
{ Args: { "p_id": string,"p_status": string,"p_version": number }; Returns: {
              "branch_id": string,
"created_at": string,
"created_by": string | null,
"customer_id": string,
"ends_at": string,
"id": string,
"notes": string | null,
"occupied_from": string,
"occupied_until": string,
"price_paisa": number,
"service_id": string,
"source": string,
"staff_id": string,
"starts_at": string,
"status": string,
"tenant_id": string,
"updated_at": string,
"version": number
            }
                          SetofOptions: {
        from: "*"
        to: "appointments"
        isOneToOne: true
        isSetofReturn: false
      } },
"check_rate_limit":
{ Args: { "p_key": string,"p_max": number,"p_window_seconds": number }; Returns: boolean
                           },
"create_appointment":
{ Args: { "p_branch_id": string,"p_customer_id": string,"p_notes"?: string,"p_service_id": string,"p_source"?: string,"p_staff_id": string,"p_starts_at": string,"p_tenant_id": string }; Returns: string
                           },
"create_customer":
{ Args: { "p_confirm_shared_phone"?: boolean,"p_email"?: string,"p_full_name": string,"p_marketing_opt_in"?: boolean,"p_notes"?: string,"p_phone": string,"p_preferred_branch_id"?: string,"p_segment"?: string,"p_tags"?: (string)[],"p_tenant_id": string }; Returns: Json
                           },
"create_invitation":
{ Args: { "p_branch_id": string,"p_email": string,"p_first_name": string,"p_last_name": string,"p_message": string,"p_role_id": string,"p_tenant_id": string }; Returns: {
              "invitation_id": string,"result": string
            }[]
                           },
"decide_leave":
{ Args: { "p_decision": string,"p_expected_version": number,"p_leave_id": string,"p_note": string }; Returns: {
              "cancelled_at": string | null,
"cancelled_by": string | null,
"created_at": string,
"decided_at": string | null,
"decided_by": string | null,
"decision_note": string | null,
"ends_on": string,
"id": string,
"leave_type": string,
"reason": string,
"requested_by": string | null,
"staff_id": string,
"starts_on": string,
"status": string,
"tenant_id": string,
"updated_at": string,
"version": number
            }
                          SetofOptions: {
        from: "*"
        to: "leave_requests"
        isOneToOne: true
        isSetofReturn: false
      } },
"delete_roster_exception":
{ Args: { "p_exception_id": string,"p_expected_version": number }; Returns: undefined
                           },
"email_claim_batch":
{ Args: { "p_lease_seconds"?: number,"p_limit"?: number }; Returns: {
              "attempt": number,"id": string,"recipient_email": string,"template_version": number,"tenant_id": string,"type": string,"variables": Json
            }[]
                           },
"email_enqueue":
{ Args: { "p_idempotency_key": string,"p_recipient": string,"p_recipient_user_id"?: string,"p_related_id"?: string,"p_related_type"?: string,"p_template_version"?: number,"p_tenant_id"?: string,"p_type": string,"p_variables": Json }; Returns: string
                           },
"email_erase_address":
{ Args: { "p_email": string,"p_keep_suppression"?: boolean }; Returns: number
                           },
"email_mark_failed":
{ Args: { "p_attempt": number,"p_error": string,"p_id": string,"p_permanent": boolean }; Returns: string
                           },
"email_mark_sent":
{ Args: { "p_attempt": number,"p_id": string,"p_provider": string,"p_provider_message_id": string }; Returns: boolean
                           },
"email_purge_expired":
{ Args: { "p_retention_days"?: number }; Returns: number
                           },
"email_record_event":
{ Args: { "p_bounce_type"?: string,"p_occurred_at": string,"p_provider_message_id": string,"p_recipient"?: string,"p_svix_id": string,"p_type": string }; Returns: string
                           },
"email_release_claim":
{ Args: { "p_attempt": number,"p_id": string }; Returns: boolean
                           },
"email_webhook_rejected":
{ Args: { "p_reason": string }; Returns: boolean
                           },
"expire_invitations":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"export_audit_events":
{ Args: { "p_action_prefixes"?: (string)[],"p_actor_type"?: string,"p_actor_user_id"?: string,"p_from"?: string,"p_outcome"?: string,"p_query"?: string,"p_query_actions"?: (string)[],"p_tenant_id": string,"p_to"?: string }; Returns: Json
                           },
"export_customers":
{ Args: { "p_include_archived"?: boolean,"p_tenant_id": string }; Returns: Json
                           },
"invitable_roles":
{ Args: { "p_tenant_id": string }; Returns: {
              "branch_id": string,"branch_name": string,"role_id": string,"role_name": string,"scope": string
            }[]
                           },
"invitation_configure":
{ Args: { "p_app_origin": string,"p_ttl_hours": number }; Returns: undefined
                           },
"invitation_preview":
{ Args: { "p_token_hash": string }; Returns: {
              "account_state": string,"branch_name": string,"email": string,"expires_at": string,"invitation_id": string,"inviter_name": string,"role_name": string,"state": string,"tenant_name": string,"tenant_slug": string
            }[]
                           },
"list_invitations":
{ Args: { "p_tenant_id": string }; Returns: {
              "accepted_at": string,"branch_id": string,"branch_name": string,"can_manage": boolean,"created_at": string,"delivery_status": string,"email": string,"expires_at": string,"first_name": string,"id": string,"invited_by_name": string,"last_name": string,"last_sent_at": string,"revoked_at": string,"role_id": string,"role_name": string,"send_count": number,"status": string
            }[]
                           },
"my_assurance":
{ Args: { "p_tenant_id"?: string }; Returns: {
              "aal": string,"has_verified_factor": boolean,"mfa_setup_required": boolean
            }[]
                           },
"my_branch_scope":
{ Args: { "p_permission": string,"p_tenant_id": string }; Returns: {
              "branch_ids": (string)[],"organization_wide": boolean
            }[]
                           },
"my_catalog_access":
{ Args: { "p_tenant_id": string }; Returns: {
              "resource_branch_ids": (string)[],"resource_labels_org": boolean,"service_branch_ids": (string)[],"service_labels_org": boolean
            }[]
                           },
"my_grantable_permissions":
{ Args: { "p_tenant_id": string }; Returns: string[]
                           },
"my_permissions":
{ Args: { "p_tenant_id": string }; Returns: string[]
                           },
"my_platform_access":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"my_workspaces":
{ Args: Record<PropertyKey, never>; Returns: {
              "can_access": boolean,"industry": string,"membership_status": string,"name": string,"plan": string,"slug": string,"tenant_id": string,"tenant_status": string
            }[]
                           },
"platform_assign_demo_user":
{ Args: { "p_branch_name"?: string,"p_role_key": string,"p_tenant_slug": string,"p_user_id": string }; Returns: string
                           },
"platform_onboard_business":
{ Args: { "p_branch_address": string,"p_branch_city": string,"p_branch_name": string,"p_industry": string,"p_name": string,"p_owner_email": string,"p_owner_first": string,"p_owner_last": string,"p_plan": string,"p_slug": string }; Returns: Json
                           },
"platform_tenant_directory":
{ Args: Record<PropertyKey, never>; Returns: {
              "branch_count": number,"created_at": string,"industry": string,"member_count": number,"name": string,"owners": Json,"plan": string,"slug": string,"status": string,"tenant_id": string,"updated_at": string
            }[]
                           },
"platform_update_tenant":
{ Args: { "p_expected_updated_at": string,"p_plan": string,"p_reason": string,"p_status": string,"p_tenant_id": string }; Returns: {
              "address": string | null,
"contact_email": string | null,
"contact_phone": string | null,
"created_at": string,
"created_by": string | null,
"currency": string,
"id": string,
"industry": string,
"name": string,
"name_normalized": string | null,
"plan": string,
"settings": NonNullable<Json>,
"settings_version": number,
"slug": string,
"status": string,
"time_zone": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "tenants"
        isOneToOne: true
        isSetofReturn: false
      } },
"portal_admin":
{ Args: { "p_payload": Json,"p_tenant_id": string }; Returns: string
                           },
"portal_auth_eligible":
{ Args: { "p_email": string,"p_operation": string,"p_slug": string }; Returns: boolean
                           },
"portal_business":
{ Args: { "p_slug": string }; Returns: {
              "name": string,"tenant_id": string
            }[]
                           },
"portal_catalog":
{ Args: { "p_slug": string }; Returns: Json
                           },
"portal_checkout_cancel":
{ Args: { "p_id": string,"p_slug": string }; Returns: boolean
                           },
"portal_checkout_catalog":
{ Args: { "p_slug": string }; Returns: Json
                           },
"portal_checkout_review":
{ Args: { "p_id": string,"p_payload": Json,"p_tenant_id": string }; Returns: string
                           },
"portal_checkout_submit":
{ Args: { "p_payload": Json,"p_request_id": string,"p_slug": string }; Returns: string
                           },
"portal_command":
{ Args: { "p_payload": Json,"p_request_id": string,"p_slug": string }; Returns: string
                           },
"portal_dashboard":
{ Args: { "p_slug": string }; Returns: Json
                           },
"portal_enroll":
{ Args: { "p_email": string,"p_slug": string,"p_user_id": string }; Returns: boolean
                           },
"portal_phone_challenge":
{ Args: { "p_slug": string,"p_user_id": string }; Returns: string
                           },
"portal_phone_record":
{ Args: { "p_approved": boolean,"p_phone": string,"p_sid": string,"p_slug": string,"p_user_id": string }; Returns: boolean
                           },
"portal_phone_status":
{ Args: { "p_slug": string }; Returns: boolean
                           },
"portal_register":
{ Args: { "p_name": string,"p_phone": string,"p_slug": string }; Returns: string
                           },
"portal_slots":
{ Args: { "p_branch_id": string,"p_day": string,"p_service_id": string,"p_slug": string,"p_staff_id": string }; Returns: {
              "starts_at": string
            }[]
                           },
"rate_limit_count":
{ Args: { "p_key": string,"p_window_seconds": number }; Returns: number
                           },
"rate_limit_reset":
{ Args: { "p_key": string }; Returns: undefined
                           },
"record_appointment_payment":
{ Args: { "p_amount_paisa": number,"p_appointment_id": string,"p_idempotency_key": string,"p_method": string,"p_reference"?: string }; Returns: Json
                           },
"record_audit_event":
{ Args: { "p_action": string,"p_actor_user_id"?: string,"p_ip"?: unknown,"p_metadata"?: Json,"p_outcome"?: string,"p_request_id"?: string,"p_tenant_id"?: string }; Returns: number
                           },
"remove_resource":
{ Args: { "p_expected_version": number,"p_resource_id": string }; Returns: string
                           },
"remove_service":
{ Args: { "p_expected_version": number,"p_service_id": string }; Returns: string
                           },
"request_leave":
{ Args: { "p_ends_on": string,"p_leave_type": string,"p_reason": string,"p_staff_id": string,"p_starts_on": string }; Returns: {
              "cancelled_at": string | null,
"cancelled_by": string | null,
"created_at": string,
"decided_at": string | null,
"decided_by": string | null,
"decision_note": string | null,
"ends_on": string,
"id": string,
"leave_type": string,
"reason": string,
"requested_by": string | null,
"staff_id": string,
"starts_on": string,
"status": string,
"tenant_id": string,
"updated_at": string,
"version": number
            }
                          SetofOptions: {
        from: "*"
        to: "leave_requests"
        isOneToOne: true
        isSetofReturn: false
      } },
"resend_invitation":
{ Args: { "p_invitation_id": string }; Returns: string
                           },
"revoke_invitation":
{ Args: { "p_invitation_id": string }; Returns: string
                           },
"role_assignment_counts":
{ Args: { "p_tenant_id": string }; Returns: {
              "assigned": number,"role_id": string
            }[]
                           },
"save_branch":
{ Args: { "p_address": string,"p_branch_id": string,"p_city": string,"p_closes_at": string,"p_expected_version": number,"p_name": string,"p_opens_at": string,"p_phone": string,"p_status": string,"p_tenant_id": string }; Returns: string
                           },
"save_custom_role":
{ Args: { "p_description": string,"p_expected_version": number,"p_name": string,"p_permissions": (string)[],"p_role_id": string,"p_scope": string,"p_tenant_id": string,"p_view_mode": string }; Returns: {
              "created_at": string,
"description": string | null,
"id": string,
"key": string | null,
"name": string,
"scope": string,
"status": string,
"tenant_id": string | null,
"updated_at": string,
"version": number,
"view_mode": string
            }
                          SetofOptions: {
        from: "*"
        to: "roles"
        isOneToOne: true
        isSetofReturn: false
      } },
"save_resource":
{ Args: { "p_branch_id": string,"p_capacity": number,"p_expected_version": number,"p_name": string,"p_notes": string,"p_resource_id": string,"p_resource_type": string,"p_status": string,"p_tenant_id": string }; Returns: {
              "branch_id": string,
"capacity": number,
"created_at": string,
"created_by": string | null,
"id": string,
"name": string,
"notes": string | null,
"resource_type_id": string,
"status": string,
"tenant_id": string,
"updated_at": string,
"version": number
            }
                          SetofOptions: {
        from: "*"
        to: "resources"
        isOneToOne: true
        isSetofReturn: false
      } },
"save_roster_exception":
{ Args: { "p_branch_id": string,"p_break_ends_at": string,"p_break_starts_at": string,"p_ends_at": string,"p_exception_id": string,"p_expected_version": number,"p_kind": string,"p_note": string,"p_on_date": string,"p_staff_id": string,"p_starts_at": string }; Returns: {
              "branch_id": string | null,
"break_ends_at": string | null,
"break_starts_at": string | null,
"created_at": string,
"created_by": string | null,
"ends_at": string | null,
"id": string,
"kind": string,
"note": string | null,
"on_date": string,
"staff_id": string,
"starts_at": string | null,
"tenant_id": string,
"updated_at": string,
"version": number
            }
                          SetofOptions: {
        from: "*"
        to: "roster_exceptions"
        isOneToOne: true
        isSetofReturn: false
      } },
"save_service":
{ Args: { "p_branch_ids": (string)[],"p_buffer_after_minutes": number,"p_buffer_before_minutes": number,"p_category": string,"p_deposit_paisa": number,"p_description": string,"p_duration_minutes": number,"p_expected_version": number,"p_name": string,"p_online_bookable": boolean,"p_price_paisa": number,"p_resource_types": (string)[],"p_service_id": string,"p_status": string,"p_tenant_id": string }; Returns: {
              "buffer_after_minutes": number,
"buffer_before_minutes": number,
"category_id": string,
"created_at": string,
"created_by": string | null,
"currency": string,
"deposit_paisa": number | null,
"description": string | null,
"duration_minutes": number,
"id": string,
"name": string,
"online_bookable": boolean,
"price_paisa": number,
"status": string,
"tenant_id": string,
"updated_at": string,
"version": number
            }
                          SetofOptions: {
        from: "*"
        to: "services"
        isOneToOne: true
        isSetofReturn: false
      } },
"save_staff_profile":
{ Args: { "p_bookable": boolean,"p_branch_ids": (string)[],"p_colour": string,"p_display_name": string,"p_expected_version": number,"p_membership_id": string,"p_skills": (string)[],"p_staff_id": string,"p_status": string,"p_tenant_id": string,"p_title": string }; Returns: {
              "bookable": boolean,
"colour": string,
"created_at": string,
"display_name": string,
"id": string,
"membership_id": string | null,
"skills": (string)[],
"status": string,
"tenant_id": string,
"title": string | null,
"updated_at": string,
"version": number
            }
                          SetofOptions: {
        from: "*"
        to: "staff_profiles"
        isOneToOne: true
        isSetofReturn: false
      } },
"save_staff_week":
{ Args: { "p_branch_id": string,"p_days": Json,"p_staff_id": string }; Returns: number
                           },
"search_customers":
{ Args: { "p_query": string,"p_tenant_id": string }; Returns: {
              "full_name": string,"id": string,"phone_masked": string
            }[]
                           },
"set_custom_role_status":
{ Args: { "p_expected_version": number,"p_role_id": string,"p_status": string }; Returns: {
              "created_at": string,
"description": string | null,
"id": string,
"key": string | null,
"name": string,
"scope": string,
"status": string,
"tenant_id": string | null,
"updated_at": string,
"version": number,
"view_mode": string
            }
                          SetofOptions: {
        from: "*"
        to: "roles"
        isOneToOne: true
        isSetofReturn: false
      } },
"set_customer_status":
{ Args: { "p_customer_id": string,"p_expected_version": number,"p_status": string }; Returns: Json
                           },
"update_business_settings":
{ Args: { "p_address": string,"p_contact_email": string,"p_contact_phone": string,"p_expected_version": number,"p_name": string,"p_settings": Json,"p_tenant_id": string }; Returns: number
                           },
"update_customer":
{ Args: { "p_confirm_shared_phone"?: boolean,"p_customer_id": string,"p_email": string,"p_expected_version": number,"p_full_name": string,"p_marketing_opt_in": boolean,"p_notes": string,"p_phone": string,"p_preferred_branch_id": string,"p_segment": string,"p_tags": (string)[] }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            
          }
        }
} as const
