Pod::Spec.new do |s|
  s.name           = 'HermesPilot'
  s.version        = '1.0.0'
  s.summary        = 'Dual-engine iOS Phone Pilot capture and input automation for Hermes Bot'
  s.description    = 'Supports local TrollVNC loopback RFB 3.8 control and dynamic TrollStore native screen capture / HID input / app launching.'
  s.license        = { :type => 'MIT' }
  s.author         = 'Hermes Bot'
  s.homepage       = 'https://github.com/yjlsx/Open-Hermes-Bot'
  s.platforms      = { :ios => '17.0' }
  s.source         = { :path => '.' }
  s.source_files   = 'Sources/**/*.swift'
  s.swift_version  = '5.9'
  s.frameworks     = 'AudioToolbox', 'AVFoundation', 'AVKit', 'CoreGraphics', 'CoreMedia', 'CoreVideo', 'Foundation', 'IOSurface', 'Network', 'QuartzCore', 'UIKit', 'UserNotifications', 'Vision'
  s.dependency 'ExpoModulesCore'
  s.dependency 'HermesCore'
end
