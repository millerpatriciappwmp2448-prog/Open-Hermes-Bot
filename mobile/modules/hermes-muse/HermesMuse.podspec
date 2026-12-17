Pod::Spec.new do |s|
  s.name           = 'HermesMuse'
  s.version        = '1.0.0'
  s.summary        = 'Native iOS transport for Muse account sessions'
  s.description    = 'Keeps Muse login cookies and account transport inside iOS.'
  s.license        = { :type => 'MIT' }
  s.author         = 'Hermes Bot'
  s.homepage       = 'https://github.com/yjlsx/Open-Hermes-Bot'
  s.platforms      = { :ios => '17.0' }
  s.source         = { :path => '.' }
  s.source_files   = 'Sources/**/*.swift'
  s.swift_version  = '5.9'
  s.frameworks     = 'AudioToolbox', 'AVFoundation', 'AVKit', 'CoreGraphics', 'CoreLocation', 'CoreMedia', 'CoreVideo', 'CryptoKit', 'MapKit', 'Network', 'QuickLook', 'Security', 'UIKit', 'WebKit'
  s.libraries      = 'z'
  s.resource_bundles = { 'HermesMuseResources' => ['Resources/*'] }
  s.dependency 'ExpoModulesCore'
  s.dependency 'HermesCore'
end
