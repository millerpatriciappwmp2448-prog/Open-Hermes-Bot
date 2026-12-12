Pod::Spec.new do |s|
  s.name           = 'HermesCue'
  s.version        = '1.0.0'
  s.summary        = 'Native iOS transport for the Cue account adapter'
  s.description    = 'Keeps Cue session cookies inside native iOS networking.'
  s.license        = { :type => 'MIT' }
  s.author         = 'Hermes Bot'
  s.homepage       = 'https://github.com/yjlsx/Open-Hermes-Bot'
  s.platforms      = { :ios => '17.0' }
  s.source         = { :path => '.' }
  s.source_files   = 'Sources/**/*.swift'
  s.swift_version  = '5.9'
  s.frameworks     = 'AudioToolbox', 'AVFoundation', 'AuthenticationServices', 'Network', 'Security', 'UIKit', 'WebKit'
  s.resource_bundles = { 'HermesCueResources' => ['Resources/*'] }
  s.dependency 'ExpoModulesCore'
  s.dependency 'HermesCore'
end
