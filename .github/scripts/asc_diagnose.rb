# frozen_string_literal: true

# Asks App Store Connect, with the same API key xcodebuild uses, what the
# app's App IDs look like, so a signing failure can be told apart from a bad
# key. Prints no secrets: only whether the key material is well formed,
# Apple's HTTP status and error codes, and each App ID's capabilities.
#
# Registers an App ID that doesn't exist yet, as for a target just added to the
# project. The export's automatic signing is meant to, but fails with "cannot
# register bundle identifier" and no reason, after the whole app has compiled.
# Exits 1 when Apple refuses, since no build can be signed without it.
#
# Usage: ruby asc_diagnose.rb <path to AuthKey_*.p8> <bundle id>...
# Reads ASC_KEY_ID and ASC_ISSUER_ID from the environment.

require "base64"
require "json"
require "net/http"
require "openssl"
require "uri"

key_path, *bundle_ids = ARGV
key_id = ENV.fetch( "ASC_KEY_ID", "" )
issuer_id = ENV.fetch( "ASC_ISSUER_ID", "" )
pem = File.exist?( key_path.to_s ) ? File.read( key_path ) : ""

puts "Key ID is 10 uppercase letters/digits: #{key_id.match?( /\A[A-Z0-9]{10}\z/ )}"
puts "Issuer ID is a UUID: #{issuer_id.match?( /\A\h{8}-\h{4}-\h{4}-\h{4}-\h{12}\z/ )}"
puts "Key file is a PEM private key: #{pem.include?( '-----BEGIN PRIVATE KEY-----' )}"

begin
  key = OpenSSL::PKey::EC.new( pem )
rescue OpenSSL::PKey::PKeyError, ArgumentError => e
  puts "Key file does not parse as an EC key: #{e.class}"
  exit 0
end
puts "Key curve: #{key.group.curve_name}"

def b64url( data ) = Base64.urlsafe_encode64( data, padding: false )

# ES256 wants the raw 64-byte r||s, not OpenSSL's DER signature
def es256( key, data )
  der = key.sign( OpenSSL::Digest.new( "SHA256" ), data )
  OpenSSL::ASN1.decode( der ).value.map {| n | n.value.to_s( 2 ).rjust( 32, "\0" ) }.join
end

now = Time.now.to_i
header = b64url( JSON.generate( alg: "ES256", kid: key_id, typ: "JWT" ) )
payload = b64url( JSON.generate( iss: issuer_id, iat: now, exp: now + 600, aud: "appstoreconnect-v1" ) )
token = "#{header}.#{payload}.#{b64url( es256( key, "#{header}.#{payload}" ) )}"

def send_request( token, request )
  attempts ||= 0
  request["Authorization"] = "Bearer #{token}"
  uri = request.uri
  Net::HTTP.start( uri.host, uri.port, use_ssl: true, open_timeout: 20, read_timeout: 30 ) do | http |
    http.request( request )
  end
rescue SocketError, SystemCallError, Timeout::Error, OpenSSL::SSL::SSLError
  attempts += 1
  raise if attempts > 2

  sleep 5
  retry
end

def get( token, path )
  send_request( token, Net::HTTP::Get.new( URI( "https://api.appstoreconnect.apple.com#{path}" ) ) )
end

def post( token, path, body )
  request = Net::HTTP::Post.new( URI( "https://api.appstoreconnect.apple.com#{path}" ) )
  request["Content-Type"] = "application/json"
  request.body = JSON.generate( body )
  send_request( token, request )
end

# Named as Xcode names the ones it registers: only letters, digits and spaces
def registered?( token, bundle_id )
  attributes = { identifier: bundle_id, name: "XC #{bundle_id.gsub( /[^A-Za-z0-9]+/, ' ' )}", platform: "IOS" }
  response = post( token, "/v1/bundleIds", { data: { type: "bundleIds", attributes: attributes } } )
  puts "  POST /v1/bundleIds: HTTP #{response.code}"
  return true if response.is_a?( Net::HTTPSuccess )

  report_errors( response.body )
  puts "::error::Apple refused to register the App ID #{bundle_id}, so this build can't be signed. " \
    "The reason is in the log above."
  false
end

def report_errors( body )
  ( JSON.parse( body )["errors"] || [] ).each do | error |
    puts "  #{error['status']} #{error['code']}: #{error['title']} - #{error['detail']}"
  end
rescue JSON::ParserError
  puts "  (response is not JSON)"
end

# Any key that can sign in can list apps, so this separates a rejected key
# from a key that lacks a particular permission.
response = get( token, "/v1/apps?limit=1&fields[apps]=bundleId" )
puts "GET /v1/apps: HTTP #{response.code}"
report_errors( response.body ) unless response.is_a?( Net::HTTPSuccess )

refused = false
bundle_ids.each do | bundle_id |
  query = URI.encode_www_form(
    "filter[identifier]" => bundle_id,
    "include" => "bundleIdCapabilities",
    "limit" => 10
  )
  response = get( token, "/v1/bundleIds?#{query}" )
  puts "GET /v1/bundleIds for #{bundle_id}: HTTP #{response.code}"
  unless response.is_a?( Net::HTTPSuccess )
    report_errors( response.body )
    next
  end
  body = JSON.parse( response.body )
  # The filter matches prefixes too, so pick out the exact App ID
  app_id = ( body["data"] || [] ).find {| d | d.dig( "attributes", "identifier" ) == bundle_id }
  unless app_id
    puts "  No App ID registered with exactly this identifier; registering it"
    refused = true unless registered?( token, bundle_id )
    next
  end
  capability_ids = ( app_id.dig( "relationships", "bundleIdCapabilities", "data" ) || [] ).map {| c | c["id"] }
  ( body["included"] || [] ).select {| c | capability_ids.include?( c["id"] ) }.each do | capability |
    settings = ( capability.dig( "attributes", "settings" ) || [] ).map do | setting |
      enabled = ( setting["options"] || [] ).select {| o | o["enabled"] }.map {| o | o["key"] }
      "#{setting['key']}=#{enabled.join( '+' )}"
    end
    puts "  #{capability.dig( 'attributes', 'capabilityType' )} #{settings.join( ' ' )}".rstrip
  end
end
exit 1 if refused
